import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CheckCircle2, Globe2, LoaderCircle, Search, ShieldCheck } from 'lucide-react'
import { Modal, request, useApp, type OnlineResult } from './model'
import { useI18n } from './i18n'

function useMatch() {
  const [match, set] = useState<OnlineResult | 'pending'>()
  const current = useRef<AbortController | null>(null)
  function clear() {
    current.current?.abort()
    set(undefined)
  }
  useEffect(() => () => current.current?.abort(), [])
  async function lookup(title: string, description = '') {
    const controller = new AbortController()
    current.current?.abort()
    current.current = controller
    set('pending')
    try {
      const result = await request('skills/preview', { title, description }, controller.signal)
      if (!controller.signal.aborted) set(result)
    } catch {
      if (!controller.signal.aborted) set({ state: 'offline' })
    }
  }
  return { match, lookup, clear }
}

function Match({ result, saved }: { result: OnlineResult | 'pending'; saved?: boolean }) {
  const { tr } = useI18n()
  if (result === 'pending')
    return (
      <div role="status" className="net-status">
        <LoaderCircle size={17} className="net-loading" />
        {tr('Checking the catalog and source…')}
      </div>
    )
  const { sources, state } = result
  if (state !== 'found' || !sources?.length)
    return (
      <div className="net-status" role="status">
        <Globe2 size={16} />
        {state === 'filtered'
          ? tr('The match did not pass the checks. Built-in skills only.')
          : state === 'none'
            ? tr('No close match. Built-in skills only.')
            : state === 'disabled'
              ? tr('Online search is off. Built-in skills only.')
              : state === 'limit'
                ? tr('No room for extra instructions. Built-in skills only.')
                : tr('Source unavailable. Built-in skills only.')}
      </div>
    )
  return (
    <div className="stack compact" role="status">
      <div className="net-success">
        <CheckCircle2 size={16} />
        {tr(saved ? 'Verified sources for this run · {count}' : 'Online skills found · {count}', {
          count: sources.length,
        })}
      </div>
      <div className="net-list">
        {sources.map((info) => (
          <div className="net-result" key={info.name}>
            <strong>{info.name}</strong>
            <a
              href={'https://github.com/' + info.source + '/blob/HEAD/' + info.path}
              target="_blank"
              rel="noopener noreferrer"
              title={'SHA-256 · ' + info.sha256}
            >
              {info.source} <ArrowUpRight size={15} />
            </a>
            <div className="net-extracts">
              {info.excerpts ? tr('Excerpts · {count}', { count: info.excerpts }) : tr('Skill loaded')}
              {info.cached ? ' · ' + tr('Cached') : ''}
            </div>
          </div>
        ))}
      </div>
      {result.partial && <small>{tr('Some topics have no usable source.')}</small>}
    </div>
  )
}

export function OnlineMatch({
  title,
  description,
  saved,
  available,
}: {
  title: string
  description: string
  saved?: OnlineResult
  available: boolean
}) {
  const { tr } = useI18n()
  const { match, lookup } = useMatch()
  if (saved && saved.state !== 'disabled') return <Match result={saved} saved />
  if (!available) return null
  if (match) return <Match result={match} />
  return (
    <div className="net-task">
      <Globe2 size={15} />
      {tr('Online search at launch')}
      <button type="button" disabled={!title.trim()} onClick={() => lookup(title, description)}>
        {tr('Check now')}
      </button>
    </div>
  )
}

export function OnlineSkills() {
  const { data, run } = useApp()
  const { tr, lang } = useI18n()
  const examples = [
    [
      tr('Full website'),
      tr('Design a landing page in React, write sales copy and optimize a PostgreSQL query'),
    ],
    ['React', tr('Optimize rendering for a React component')],
    [tr('Landing page'), tr('Design a landing page for a studio')],
    ['PostgreSQL', tr('Optimize a PostgreSQL query')],
    [tr('Copy + design'), tr('Write sales copy and design a landing page')],
  ]
  const enabled = data.onlineSkills
  const [busy, setBusy] = useState(false)
  const [title, edit] = useState(examples[0][1])
  const { match, lookup, clear } = useMatch()
  // Opening the example only checks a public sample. Custom text is checked on submit.
  useEffect(() => {
    if (enabled && examples.some(([, text]) => text === title)) void lookup(title)
    else clear()
  }, [enabled])
  async function toggle() {
    setBusy(true)
    try {
      await run('skills/settings', { enabled: !enabled })
    } catch {
      /* run displays the error on the board */
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr('Online skills')}>
      <div className="stack net-skills">
        <div className="net-mode">
          <div className="net-globe">
            <Globe2 size={23} />
          </div>
          <div>
            <strong id="search-mode">{tr('Find skills automatically')}</strong>
            <p>
              {enabled
                ? tr('The agent picks the useful techniques for each step and combines them into one result.')
                : tr('Online search is off. Built-in skills only.')}
            </p>
          </div>
          <button
            className="net-switch"
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-labelledby="search-mode"
            onClick={toggle}
            disabled={busy || data.offlineOnly}
          >
            <span />
          </button>
        </div>
        {enabled && (
          <>
            <form
              className="stack compact"
              onSubmit={(e) => {
                e.preventDefault()
                if (title.trim()) void lookup(title)
              }}
            >
              <label htmlFor="sample-task">{tr('Try a task without running the agent')}</label>
              <div className="row net-query">
                <textarea
                  rows={2}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                  id="sample-task"
                  maxLength={400}
                  placeholder={tr('Describe a task')}
                  value={title}
                  onChange={(e) => {
                    clear()
                    edit(e.target.value)
                  }}
                />
                <button className="primary" disabled={!title.trim() || match === 'pending'}>
                  <Search size={16} />
                  {tr('Find')}
                </button>
              </div>
              <div className="net-examples">
                {examples.map(([label, text]) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={title === text}
                    onClick={() => {
                      edit(text)
                      void lookup(text)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </form>
            {match && (
              <div>
                <Match result={match} />
                {match !== 'pending' && match.count && (
                  <p className="net-count">
                    {tr('Skills in the index · {count}', { count: match.count.toLocaleString(lang) })}
                  </p>
                )}
              </div>
            )}
          </>
        )}
        <div className="net-privacy">
          <ShieldCheck size={17} />
          <p>
            {tr(
              'The search runs on this Mac. Sources see the requested skill names. Your task text stays private during search. Scripts are never installed.',
            )}
          </p>
        </div>
      </div>
    </Modal>
  )
}
