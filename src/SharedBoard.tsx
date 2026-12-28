import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, Globe2, Link2, Trash2 } from 'lucide-react'
import { LanguageSwitch, useI18n } from './i18n'
import { localizedWorkspace } from './localize'
import { CopyBox, Modal, request, useApp, type Data } from './model'

const invitation = /^http:\/\/127\.0\.0\.1:4317\/#board=([\w-]{43}\.[\w-]{43})$/
export const boardCode = new URLSearchParams(location.hash.slice(1)).get('board')
export const boardId = new URLSearchParams(location.search).get('board')
if (boardCode) history.replaceState(null, '', '/')
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#board=')) location.reload()
})

export function SharedPage({
  children,
}: {
  children: (data: Data, change: (data: Data) => void) => ReactNode
}) {
  const { tr, lang } = useI18n()
  const [data, setData] = useState<Data>()
  const [offer, setOffer] = useState<{ name: string; joined: boolean }>()
  const [error, fail] = useState('')
  const [name, rename] = useState('')
  const [busy, wait] = useState(false)
  const [attempt, retry] = useState(0)
  function change(next: Data) {
    setData((old) => (old && old.revision >= next.revision ? old : next))
  }
  useEffect(() => {
    let ended = false,
      timer = 0
    let revision: number | undefined
    async function refresh() {
      try {
        const r = await request('board/read', { id: boardId, revision })
        if (ended) return
        if (r.data) {
          change(r.data)
          revision = r.data.revision
        }
        fail('')
      } catch (e) {
        if (ended) return
        fail((e as Error).message)
        if ((e as { status?: number }).status === 403) {
          setData(undefined)
          return
        }
      }
      timer = window.setTimeout(refresh, document.hidden ? 5000 : 1200)
    }
    async function start() {
      fail('')
      try {
        const local = await request('session', {})
        if (ended) return
        if (boardCode) {
          const info = await request('board/preview', { code: boardCode })
          if (ended) return
          setOffer(info)
          if (!local.me.defaultName) rename(local.me.name.slice(0, 60))
        } else await refresh()
      } catch (e) {
        if (!ended) fail((e as Error).message)
      }
    }
    start()
    return () => {
      ended = true
      clearTimeout(timer)
    }
  }, [attempt])
  if (data)
    return (
      <>
        {error && (
          <div className="offline" role="status">
            {error} <a href="/">{tr('Go to workspace')}</a>
          </div>
        )}
        {children(localizedWorkspace(data, lang), change)}
      </>
    )
  return (
    <main className="intro">
      <form
        className="modal stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!offer || busy) return
          wait(true)
          fail('')
          try {
            const { data, projectId } = await request('board/join', { code: boardCode, name })
            if (projectId && !offer.joined) localStorage.setItem(data.teams[0].id, projectId)
            location.replace('/?board=' + data.boardId)
          } catch (e) {
            fail((e as Error).message)
            wait(false)
          }
        }}
      >
        <div className="brand">
          <img src="/potok.svg" alt="" />
          Flockwork
        </div>
        <LanguageSwitch />
        {offer ? (
          <>
            <h2>{tr('Team “{team}”', { team: offer.name })}</h2>
            <p>{tr('The team can see your name and changes. Keep Flockwork open on both Macs.')}</p>
            {!offer.joined && (
              <label>
                {tr('What’s your name?')}
                <input
                  autoFocus
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
            )}
            <button className="primary" disabled={busy || (!offer.joined && !name.trim())}>
              {busy ? tr('Connecting…') : offer.joined ? tr('Open') : tr('Join team')} <ArrowRight />
            </button>
          </>
        ) : (
          !error && <p role="status">{tr('Connecting…')}</p>
        )}
        {error && (
          <>
            <p className="warning" role="alert">
              {error}
            </p>
            {!offer && (
              <button type="button" className="secondary" onClick={() => retry(attempt + 1)}>
                {tr('Check connection')}
              </button>
            )}
          </>
        )}
        <a href="/">{tr('Go to workspace')}</a>
      </form>
    </main>
  )
}

export function InternetInvite() {
  const { data, project, team, run } = useApp()
  const { tr, time } = useI18n()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [created, mark] = useState(false)
  const entry = data.invitations?.find((e) => e.projectId === project.id && e.until > Date.now())
  async function update() {
    wait(true)
    fail('')
    try {
      if (entry) await run('board/revoke', { id: entry.id })
      else await run('board/invite', { projectId: project.id })
      mark(!entry)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="info stack compact">
      <strong className="inline">
        <Globe2 size={17} />
        {tr('Over the internet')}
      </strong>
      <p>
        {tr('Your friend can view and edit all projects in “{team}”, including comments and results.', {
          team: team.name,
        })}
      </p>
      <p>
        {tr(
          'Both Macs need Flockwork 0.10 or later running. Encrypted messages travel via the public EMQX relay. Share only with someone you trust.',
        )}
      </p>
      {entry && (
        <>
          <CopyBox value={entry.link} label={tr('Copy link')} />
          <p>
            {tr('The link opens in your friend’s local app. Single use, valid until {date}.', {
              date: time(entry.until),
            })}
          </p>
        </>
      )}
      {!entry && created && (
        <p role="status">{tr('Invitation closed. Check team members for new arrivals.')}</p>
      )}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      <button disabled={busy} className={entry ? 'secondary' : 'primary'} onClick={update}>
        <Link2 />
        {busy ? tr('Connecting…') : entry ? tr('Revoke link') : tr('Create internet link')}
      </button>
    </section>
  )
}

export function SharedTeams() {
  const { data, run } = useApp()
  const { tr } = useI18n()
  const [link, edit] = useState('')
  const [error, fail] = useState(false)
  if (data.boardId)
    return (
      <a className="secondary" href="/">
        {tr('Go to workspace')}
      </a>
    )
  if (!data.canLaunch) return null
  return (
    <>
      {data.boards?.map((b) => (
        <div className="row" key={b.id}>
          <button className="item spacer" onClick={() => location.assign('/?board=' + b.id)}>
            <Globe2 size={17} />
            <span className="truncate">{b.name}</span>
          </button>
          <button
            className="icon"
            title={tr('Forget board')}
            onClick={() => {
              if (confirm(tr('Remove this board from this Mac? You will need a new invitation.')))
                run('board/forget', { id: b.id })
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <form
        className="stack compact info"
        onSubmit={(e) => {
          e.preventDefault()
          const code = invitation.exec(link.trim())?.[1]
          if (!code) return fail(true)
          location.assign('/#board=' + code)
        }}
      >
        <label>
          {tr('Join by link')}
          <input
            type="text"
            placeholder={tr('Paste a team invitation')}
            value={link}
            onChange={(e) => {
              edit(e.target.value)
              fail(false)
            }}
          />
        </label>
        {error && <p role="alert">{tr('Check the team invitation link.')}</p>}
        <button className="secondary" disabled={!link.trim()}>
          {tr('Open invitation')}
        </button>
      </form>
    </>
  )
}

export function NewTask() {
  const { project, team, run, close } = useApp()
  const { tr } = useI18n()
  const [title, rename] = useState('')
  const [description, describe] = useState('')
  const [assignee, assign] = useState('')
  const [busy, wait] = useState(false)
  return (
    <Modal title={tr('New task')} small>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          wait(true)
          try {
            await run('create_task', {
              projectId: project.id,
              title,
              description,
              assignee: assignee || null,
            })
            close()
          } catch {
            wait(false)
          }
        }}
      >
        <label>
          {tr('Task title')}
          <input autoFocus maxLength={90} required value={title} onChange={(e) => rename(e.target.value)} />
        </label>
        <label>
          {tr('Description')}
          <textarea
            rows={4}
            maxLength={12000}
            value={description}
            onChange={(e) => describe(e.target.value)}
          />
        </label>
        <label>
          {tr('Assignee')}
          <select value={assignee} onChange={(e) => assign(e.target.value)}>
            <option value="">{tr('Unassigned')}</option>
            {team.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" disabled={busy || !title.trim()}>
          {tr('Create task')}
        </button>
      </form>
    </Modal>
  )
}
