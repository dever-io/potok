// Preloaded only by the offline browser test, including when run against the packaged server.
const entries = [
  'vercel-labs/agent-skills/vercel-react-best-practices',
  'anthropics/skills/frontend-design',
  'coreyhaines31/marketingskills/copywriting',
  'anthropics/skills/pdf',
  'stripe/ai/stripe-best-practices',
  'github/awesome-copilot/postgresql-code-review',
  'coreyhaines31/marketingskills/seo-audit',
]
globalThis.fetch = async (url) => {
  const { pathname, searchParams, hostname } = new URL(url)
  if (hostname === 'www.skills.sh') {
    if (pathname === '/sitemap.xml')
      return new Response('<loc>https://www.skills.sh/sitemap-skills-1.xml</loc>')
    if (pathname === '/sitemap-skills-1.xml')
      return new Response(entries.map((s) => '<loc>https://www.skills.sh/' + s + '</loc>').join(''))
    if (pathname === '/tele/audit') {
      const skill = searchParams.get('skills')
      if (skill === 'pdf') throw Error('Disconnected')
      if (skill === 'stripe-best-practices') await new Promise((resolve) => setTimeout(resolve, 550))
      return Response.json({
        [skill]: { ath: { risk: 'safe' }, socket: { risk: skill === 'seo-audit' ? 'high' : 'low' } },
      })
    }
  }
  if (hostname === 'raw.githubusercontent.com') {
    const name = pathname.includes('/react-best-practices/')
      ? 'vercel-react-best-practices'
      : pathname.split('/').at(-2)
    return new Response(
      [
        '---',
        'name: ' + name,
        'description: Local fixture',
        '---',
        'For ' +
          name +
          ', check that the proposed changes improve a measurable outcome and explain the main constraint. Give a focused example of the requested behavior for ' +
          name +
          '.',
        'Use clear examples to explain the approach and the tradeoffs. Contrast a typical input with an edge case and describe the results for each one. Pick a concrete example for the current situation.',
      ].join('\n'),
    )
  }
  throw Error('Unexpected request')
}
