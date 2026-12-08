import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import TeamGovernance from './TeamGovernance.jsx'

// This component only talks to the user's same-origin Core. No company session,
// invitation or channel content is persisted in browser storage or personal chat.
export default function TeamChat() {
  const [connection, setConnection] = useState(null), [workspace, setWorkspace] = useState(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const [origin, setOrigin] = useState(''), [invitation, setInvitation] = useState(''), [confirmed, setConfirmed] = useState(false), [allowHttp, setAllowHttp] = useState(false)
  const [channelId, setChannelId] = useState(''), [messages, setMessages] = useState([]), [draft, setDraft] = useState('')
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [prompt, setPrompt] = useState(''), [selected, setSelected] = useState([]), [review, setReview] = useState(null)
  const [memberName, setMemberName] = useState(''), [inviteResult, setInviteResult] = useState(null)
  const [channelName, setChannelName] = useState(''), [channelKind, setChannelKind] = useState('human')
  const [channelVisibility, setChannelVisibility] = useState('workspace'), [channelMembers, setChannelMembers] = useState([])
  const [liveStatus, setLiveStatus] = useState('Connecting'), [syncVersion, setSyncVersion] = useState(0)
  const [directMember, setDirectMember] = useState(''), [threadRoot, setThreadRoot] = useState(null), [mentionIds, setMentionIds] = useState([])
  const [search, setSearch] = useState(''), [results, setResults] = useState([]), [searchPage, setSearchPage] = useState(null), [mentionsOnly, setMentionsOnly] = useState(false)
  const [aiRoute, setAiRoute] = useState(''), [documents, setDocuments] = useState([])
  const [showChannels, setShowChannels] = useState(false)
  const [showMembers, setShowMembers] = useState(false), [aiOpen, setAiOpen] = useState(false), [showMentions, setShowMentions] = useState(false)
  const [searchResult, setSearchResult] = useState(null), [hasNewMessages, setHasNewMessages] = useState(false)
  const timelineRef = useRef(null), followingLatest = useRef(true), historyAnchor = useRef(null), lastMessage = useRef(null)
  const searchEpoch = useRef(0), pendingThread = useRef(null)
  const generation = useRef(0), channelRef = useRef(''), workspaceRef = useRef(null)
  const channel = workspace?.channels.find(row => row.id === channelId)
  const owner = workspace?.me.role === 'owner', manager = ['owner', 'admin'].includes(workspace?.me.role), canWrite = workspace?.me.role !== 'viewer'
  const run = async (fn) => {
    setBusy(true); setError(''); setNotice('')
    try { await fn() } catch (e) { setError(e.message || 'Company request failed. Do not automatically retry AI requests.') }
    finally { setBusy(false) }
  }
  useEffect(() => {
    let live = true
    api.teamConnection().then(value => { if (live) setConnection(value) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false; generation.current++ }
  }, [])
  useEffect(() => {
    if (!connection?.connected) return
    let live = true, timer, cursor = null, failures = 0
    const controller = new AbortController(), options = { signal: controller.signal }
    const load = async () => {
      const value = await api.teamWorkspace(options)
      if (!live) return
      const previous = workspaceRef.current, current = channelRef.current
      const before = previous?.channels.find(c => c.id === current), after = value.channels.find(c => c.id === current)
      if (!after || before?.acl_revision !== after.acl_revision || previous?.me.ai !== value.me.ai || !value.historyRevision || previous?.historyRevision !== value.historyRevision) {
        generation.current++; setMessages([]); setReview(null); setSelected([])
      }
      searchEpoch.current++; setResults([]); setSearchPage(null); setSearchResult(null)
      workspaceRef.current = value; setWorkspace(value)
      setChannelId(id => value.channels.some(c => c.id === id) ? id : value.channels[0]?.id ?? '')
      setSyncVersion(version => version + 1)
      return value.syncCursor
    }
    const watch = async () => {
      try {
        if (!cursor) cursor = await load()
        if (!live) return
        if (!cursor) { setLiveStatus('Live sync unavailable — upgrade company server'); return }
        setLiveStatus('Live')
        const result = await api.teamSync(cursor, options)
        if (!live) return
        if (result.changed) cursor = await load()
        else cursor = result.cursor
        failures = 0
        // Coalesce bursts and leave room for send/admin actions under server admission limits.
        if (live) timer = setTimeout(watch, result.changed ? 2000 : 200)
      } catch (e) {
        if (!live || e.name === 'AbortError') return
        generation.current++; searchEpoch.current++; setResults([]); setSearchPage(null); setSearchResult(null); setDocuments([]); setMessages([]); setSelected([]); setReview(null); setInviteResult(null)
        setError(e.message)
        if ([401, 403].includes(e.status)) { setWorkspace(null); workspaceRef.current = null; setChannelId(''); setLiveStatus('Access expired or revoked'); return }
        cursor = null; setLiveStatus('Reconnecting')
        timer = setTimeout(watch, Math.min(30000, 2000 * 2 ** Math.min(failures++, 4)))
      }
    }
    watch()
    return () => { live = false; clearTimeout(timer); controller.abort() }
  }, [connection])
  useEffect(() => {
    channelRef.current = channelId
    followingLatest.current = true; historyAnchor.current = null; lastMessage.current = null; setHasNewMessages(false); setShowMentions(false)
    setMessages([]); setSelected([]); setReview(null); setPrompt(''); setDraft(''); setThreadRoot(pendingThread.current); pendingThread.current = null; setMentionIds([]); setDocuments([]); generation.current++
  }, [channelId, connection])
  useEffect(() => {
    if (!channelId || !connection?.connected) { setMessagesLoading(false); return }
    setMessagesLoading(true)
    let live = true
    const controller = new AbortController(), version = generation.current
    const request = threadRoot ? api.teamHistory(channelId, { rootId: threadRoot }, { signal: controller.signal }) : api.teamMessages(channelId, { signal: controller.signal })
    request.then(value => {
      if (live && generation.current === version) setMessages(rows => mergeTimeline(rows, value.messages))
    }).catch(e => { if (live && e.name !== 'AbortError') { setMessages([]); setReview(null); setSelected([]); setError(e.message) } }).finally(() => { if (live && generation.current === version) setMessagesLoading(false) })
    return () => { live = false; controller.abort() }
  }, [channelId, connection, syncVersion, threadRoot])
  useLayoutEffect(() => {
    const timeline = timelineRef.current
    if (!timeline) return
    const latest = messages.at(-1)?.id
    if (historyAnchor.current) {
      timeline.scrollTop = historyAnchor.current.top + timeline.scrollHeight - historyAnchor.current.height
      historyAnchor.current = null
    } else if (followingLatest.current) {
      timeline.scrollTop = timeline.scrollHeight
    } else if (latest && lastMessage.current && latest !== lastMessage.current) setHasNewMessages(true)
    lastMessage.current = latest
  }, [messages])
  const jumpToLatest = () => {
    followingLatest.current = true; setHasNewMessages(false)
    if (timelineRef.current) timelineRef.current.scrollTop = timelineRef.current.scrollHeight
  }
  const refreshMessages = async (id) => { const version = generation.current, value = threadRoot ? await api.teamHistory(id, { rootId: threadRoot }) : await api.teamMessages(id); if (channelRef.current === id && generation.current === version) setMessages(rows => mergeTimeline(rows, value.messages)) }
  const refreshWorkspace = async () => setWorkspace(await api.teamWorkspace())
  const openThread = root => { if (root === threadRoot) return; generation.current++; followingLatest.current = true; historyAnchor.current = null; lastMessage.current = null; setHasNewMessages(false); setMessages([]); setThreadRoot(root); setSelected([]); setReview(null); setDocuments([]) }
  const searchMessages = async (onlyMentions, before) => {
    const epoch = ++searchEpoch.current, value = await api.teamSearch({ query: search, mentionsOnly: onlyMentions, ...(before ? { before } : {}) })
    if (searchEpoch.current !== epoch) return
    setSearchResult({ query: search, mentionsOnly: onlyMentions }); setResults(rows => before ? [...rows, ...value.messages] : value.messages); setSearchPage(value.hasMore ? value.nextBefore : null); setMentionsOnly(onlyMentions)
  }
  const readDocuments = async files => {
    const version = generation.current
    setDocuments([]); setReview(null)
    if (files.length > 3) throw Error('Choose up to three text documents.')
    const chosen = []
    for (const file of files) {
      if (!/\.(txt|md|csv|json)$/i.test(file.name) || file.size > 12000 || file.name.length > 80) throw Error('Use text/Markdown/CSV/JSON files up to 12 KB with names up to 80 characters.')
      const content = await file.text()
      if (!content.trim() || content.length > 6000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(content)) throw Error('Each document must be plain text up to 6,000 characters.')
      chosen.push({ name: file.name, text: content })
    }
    if (generation.current === version) { setDocuments(chosen); setReview(null) }
  }

  const activeMembers = workspace?.members.filter(member => member.active !== false) ?? []
  const aiAvailable = canWrite && workspace?.me.ai && workspace?.ai.configured

  return <section className="team-workspace" aria-label="Company workspace">
    <header className="team-heading"><div><p className="team-eyebrow"><span className="team-brand-mark" aria-hidden="true">R</span> RAGAM / COMPANY WORKSPACE</p><h1>{workspace?.name ?? 'A space for your people.'}</h1>
      <p>Your people. Your conversations. Your company’s server.</p></div>
      {connection?.connected || (!connection && error) ? <button type="button" disabled={busy} onClick={() => run(async () => {
        const value = await api.teamDisconnect(); generation.current++; setConnection({ connected: false }); workspaceRef.current = null; setWorkspace(null); setChannelId(''); setMessages([]); setReview(null); setInviteResult(null)
        searchEpoch.current++; setResults([]); setSearchPage(null); setSearchResult(null); setDocuments([]); setMentionIds([])
        setNotice(value.remoteRevocation === 'not_established' ? 'Local session removed. Server logout could not be confirmed; ask your owner to revoke it, or wait for expiry.' : 'Disconnected. Company history remains on its server.')
      })}>{connection?.connected ? 'Disconnect' : 'Clear local company connection'}</button> : null}
    </header>
    {error ? <p className="team-error" role="alert">{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {!connection ? <p role="status">{error ? 'Cannot open the company connection. Retry after fixing the error, or clear its saved local credentials.' : 'Checking your private company connection…'}</p> : !connection.connected ? <form className="team-connect" onSubmit={event => { event.preventDefault(); run(async () => {
      const value = await api.teamConnect({ origin, invitation, confirmed, allowHttp }); setInvitation(''); setConfirmed(false); setConnection(value)
    }) }}>
      <h2>Join a company workspace</h2><p>Your administrator supplies the server address and a one-use invitation. This does not share your personal chats, files or provider keys.</p>
      <label>Company HTTPS server<input type="url" required value={origin} placeholder="https://chat.your-company.example" onChange={e => { setOrigin(e.target.value); setConfirmed(false) }} /></label>
      <label>One-use invitation<input type="password" required autoComplete="off" value={invitation} onChange={e => setInvitation(e.target.value.trim())} /></label>
      <label className="team-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required />I trust this exact company server and approve sending it my invitation.</label>
      <details><summary>Private-network development</summary><label className="team-check"><input type="checkbox" checked={allowHttp} onChange={e => { setAllowHttp(e.target.checked); setConfirmed(false) }} />Allow unencrypted HTTP. Only use on loopback or a protected private network; credentials and messages can otherwise be intercepted.</label></details>
      <button disabled={busy || !confirmed} type="submit">{busy ? 'Connecting…' : 'Connect to company'}</button>
      <p className="team-muted">The company controls membership and stored messages. This is not end-to-end encrypted. Sessions expire after eight hours; request a new invitation to reconnect.</p>
    </form> : !workspace ? <p role="status">Loading company channels…</p> : <>
      <div className="team-session"><span><span className="team-status-dot" aria-hidden="true" />Connected as <strong>{workspace.me.name}</strong> · {workspace.me.role}</span><span role="status" className="team-live-status" data-live={liveStatus === 'Live'}>{liveStatus}</span><details><summary>Connection details</summary><p>{connection.origin}<br />Session until {new Date(connection.expiresAt).toLocaleString()}</p></details></div>
      <button className="team-mobile-nav" type="button" aria-expanded={showChannels} aria-controls="team-channel-sidebar" onClick={() => setShowChannels(value => !value)}>{showChannels ? 'Hide conversations ↑' : 'Browse conversations ↓'}<span>{channel?.kind === 'dm' ? '@' : '#'} {channel?.name}</span></button>
      <div className={`team-layout${showChannels ? ' team-channels-open' : ''}`}>
        <aside className="team-channels" id="team-channel-sidebar" aria-label="Company channels">
          <div className="team-space-label"><span className="team-space-avatar" aria-hidden="true">{initials(workspace.name)}</span><div><strong>{workspace.name}</strong><span>Company-owned workspace</span></div></div>
          <button className="team-inbox-button" type="button" disabled={busy} onClick={() => run(() => searchMessages(true))}>Mentions for me</button>
          {['human', 'ai', 'dm'].map(kind => <div className="team-channel-group" key={kind}><h3>{kind === 'dm' ? 'Direct conversations' : kind === 'ai' ? 'Shared AI conversations' : 'Team conversations'}<span>{workspace.channels.filter(c => c.kind === kind).length}</span></h3>
            {!workspace.channels.some(c => c.kind === kind) ? <p className="team-channel-empty">{kind === 'dm' ? 'Start a direct conversation below.' : 'No channels yet.'}</p> : null}
            {workspace.channels.filter(c => c.kind === kind).map(c => <button key={c.id} type="button" aria-pressed={c.id === channelId} onClick={() => { if (!busy) { setChannelId(c.id); setShowChannels(false) } }} disabled={busy}><span className="team-channel-symbol" aria-hidden="true">{kind === 'dm' ? '@ ' : '# '}</span>{c.name}{c.visibility === 'private' ? ' · Private' : ''}</button>)}
          </div>)}
          {canWrite ? <form onSubmit={e => { e.preventDefault(); run(async () => { const result = await api.teamDirect(directMember); await refreshWorkspace(); setChannelId(result.id); setDirectMember('') }) }}>
            <label>Direct message member<select required value={directMember} onChange={e => setDirectMember(e.target.value)}><option value="">Choose a member</option>{workspace.members.filter(m => m.id !== workspace.me.id && m.active !== false).map(m => <option value={m.id} key={m.id}>{m.name}</option>)}</select></label>
            <button disabled={busy || !directMember}>Open direct conversation</button><p className="team-muted">Company-owned DMs are visible to both participants and the company owner. Reopening restores retained history to the original active pair.</p>
          </form> : null}
          <p className="team-sidebar-note">Private channels are restricted to selected members + owner. Live updates never invoke AI.</p>
        </aside>
        <div className="team-conversation" data-ai-open={aiOpen}><header className="team-conversation-heading"><div><div className="team-conversation-title"><span aria-hidden="true">{channel?.kind === 'dm' ? '@' : '#'}</span><h2>{channel?.name ?? 'Select a channel'}</h2>{channel?.visibility === 'private' ? <span className="team-visibility-badge">Private</span> : null}</div><p>{channel?.kind === 'dm' ? 'Visible to the participants and company owner.' : channel?.kind === 'ai' ? 'Shared AI, always reviewed. No automatic channel reading.' : 'A place for the team. No bot silently reads this channel.'}</p></div>
            <div className="team-header-actions">{aiAvailable ? <button type="button" disabled={busy} aria-expanded={aiOpen} aria-controls="team-ai-panel" onClick={() => setAiOpen(value => !value)}>Ask AI</button> : null}<button type="button" aria-expanded={showMembers} aria-controls="team-people-panel" onClick={() => setShowMembers(value => !value)}>People · {activeMembers.length}</button></div>
          </header>
          <form className="team-search" role="search" aria-label="Search company history" onSubmit={e => { e.preventDefault(); run(() => searchMessages(false)) }}>
            <label><span className="team-sr-only">Search accessible company messages</span><input type="search" placeholder="Search company messages…" maxLength={160} value={search} onChange={e => { searchEpoch.current++; setSearch(e.target.value); setResults([]); setSearchPage(null); setSearchResult(null) }} /></label>
            <button disabled={busy || !search.trim()}>Search company history</button>
          </form>
          {searchResult ? <section className="team-search-results" aria-label="Authorized search results"><header><div><h3>{searchResult.mentionsOnly ? 'Your mentions' : 'Search results'}</h3><p role="status">{results.length ? `${results.length} matching messages${searchPage ? ' · more available' : ''}` : searchResult.mentionsOnly ? 'No mentions found in conversations you can access.' : `No accessible messages match “${searchResult.query}”.`}</p></div><button type="button" onClick={() => { searchEpoch.current++; setResults([]); setSearchPage(null); setSearchResult(null) }}>Close search</button></header>
            {results.map(message => <article key={message.id}><strong>#{message.channelName} · {message.author}</strong><p>{message.text}</p><button type="button" disabled={busy} onClick={() => { if (message.channel_id === channelId) openThread(message.root_id ?? message.id); else { pendingThread.current = message.root_id ?? message.id; setChannelId(message.channel_id) } searchEpoch.current++; setResults([]); setSearchResult(null) }}>Open conversation</button></article>)}
            {searchPage ? <button type="button" disabled={busy} onClick={() => run(() => searchMessages(mentionsOnly, searchPage))}>More matching messages</button> : null}
          </section> : null}
          {showMembers ? <section id="team-people-panel" className="team-people" aria-label="Company people"><header><div><h3>People in this workspace</h3><p>Membership, not online presence. This list does not grant channel access.</p></div><button type="button" onClick={() => setShowMembers(false)}>Close people</button></header><ul>{activeMembers.map(member => <li key={member.id}><span className="team-person-avatar" aria-hidden="true">{initials(member.name)}</span><span><strong>{member.name}{member.id === workspace.me.id ? ' (you)' : ''}</strong><small>{roleLabel(member.role)}</small></span></li>)}</ul></section> : null}
          {manager && channel?.visibility === 'private' && channel?.kind !== 'dm' ? <PrivateChannelMembers key={`${channel.id}:${channel.acl_revision}`} channel={channel} members={workspace.members} busy={busy} onSave={ids => run(async () => {
            await api.teamChannelMembers(channel.id, { memberIds: ids, expectedRevision: channel.acl_revision }); setReview(null); setSelected([]); await refreshWorkspace()
          })} /> : null}
          {threadRoot ? <div className="team-thread-bar"><div><strong>Thread</strong><span>Replies stay in this conversation · #{threadRoot}</span></div><button type="button" disabled={busy} onClick={() => openThread(null)}>Back to channel</button></div> : null}
          <div className="team-messages" ref={timelineRef} role="region" tabIndex={0} aria-label="Channel messages" aria-busy={messagesLoading} aria-live="off" onScroll={e => { const element = e.currentTarget; followingLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; if (followingLatest.current) setHasNewMessages(false) }}>
            {messagesLoading && !messages.length ? <p className="team-muted" role="status">Loading conversation…</p> : null}
            {!messages.length && !messagesLoading ? <div className="team-empty-conversation"><span aria-hidden="true">{threadRoot ? '↳' : '#'}</span><h3>{threadRoot ? 'This thread is quiet.' : channel ? `Welcome to ${channel.name}` : 'Your next conversation starts here.'}</h3><p>{!channel ? 'Choose a channel from the sidebar to get started.' : canWrite ? 'Say hello, share an update, or start a discussion. Sending a message never invokes AI.' : 'You have viewer access. Messages will appear here when the team posts.'}</p></div> : null}
            {messages.map((message, index) => <React.Fragment key={message.id}>
              {index === 0 || dayKey(message.at) !== dayKey(messages[index - 1].at) ? <div className="team-date-divider"><span>{dayLabel(message.at)}</span></div> : null}
              <article className={`team-message team-message-${message.kind}`}>
              <div className="team-message-avatar" aria-hidden="true">{message.kind === 'ai' ? 'AI' : initials(message.author)}</div><div className="team-message-body">
              <div className="team-message-meta"><strong>{message.kind === 'ai' ? `AI · requested by ${message.author}` : message.author}</strong><time title={new Date(message.at).toLocaleString()} dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                {aiAvailable ? <label className="team-check" hidden={!aiOpen}><input type="checkbox" aria-label={`Include message ${message.id} in AI context`} disabled={busy || (!selected.includes(message.id) && selected.length >= 20)} checked={selected.includes(message.id)} onChange={e => { setAiOpen(true); setReview(null); setSelected(ids => e.target.checked ? [...ids, message.id] : ids.filter(id => id !== message.id)) }} />AI context</label> : null}
              </div>
              {message.provenance ? <details><summary>Approved AI request · {message.provenance.provider} / {message.provenance.model}</summary><pre>{message.provenance.approvedPrompt}</pre></details> : null}
              <p>{message.text}</p>
              {message.mentionIds?.length ? <p className="team-muted">Mentioned: {message.mentionIds.map(id => workspace.members.find(m => m.id === id)?.name ?? 'Former member').join(', ')}</p> : null}
              <button className="team-reply-button" type="button" disabled={busy} onClick={() => openThread(message.root_id ?? message.id)}>Open thread / reply</button>
              </div></article></React.Fragment>)}
          </div>
          {hasNewMessages ? <button className="team-new-messages" type="button" onClick={jumpToLatest}>New messages · Jump to latest ↓</button> : null}
          <button className="team-history-button" type="button" disabled={busy || !messages.length || messages.length >= 1000} onClick={() => run(async () => { const version = generation.current, page = await api.teamHistory(channelId, { before: messages[0].id, ...(threadRoot ? { rootId: threadRoot } : {}) }); if (generation.current === version) { if (timelineRef.current && page.messages.length) historyAnchor.current = { height: timelineRef.current.scrollHeight, top: timelineRef.current.scrollTop }; setMessages(rows => mergeTimeline(rows, page.messages)); if (!page.messages.length) setNotice('No older messages in this conversation.') } })}>Load older messages</button>
          {messages.length >= 1000 ? <p className="team-muted" role="status">Showing the latest 1,000 loaded messages. Use company search to find older history.</p> : null}
          <form className="team-compose" onSubmit={e => { e.preventDefault(); if (busy || !canWrite || !draft.trim() || !channelId) return; followingLatest.current = true; setHasNewMessages(false); run(async () => { const id = channelId; await api.teamPost(id, draft, { ...(threadRoot ? { rootId: threadRoot } : {}), ...(mentionIds.length ? { mentionIds } : {}) }); setMentionIds([]); setDraft(''); await refreshMessages(id) }) }}>
            <label><span className="team-sr-only">Message to # {channel?.name}</span><textarea required rows={2} maxLength={4000} placeholder={threadRoot ? 'Reply to this thread…' : channel?.kind === 'dm' ? 'Write a direct message…' : `Message #${channel?.name ?? 'channel'}…`} value={draft} disabled={busy || !canWrite || !channelId} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!busy && canWrite && draft.trim() && channelId) e.currentTarget.form?.requestSubmit() }
            }} /></label>
            <div className="team-compose-actions"><div>{canWrite ? <button className="team-mention-toggle" type="button" disabled={busy} aria-expanded={showMentions} aria-controls="team-mention-picker" onClick={() => setShowMentions(value => !value)}>Mention people{mentionIds.length ? ` · ${mentionIds.length}` : ''}</button> : null}<span className="team-compose-hint">{canWrite ? 'Enter to send · Shift+Enter for a new line' : 'Viewer access · read only'}</span></div><div><span className="team-character-count" aria-label="Message character count">{draft.length.toLocaleString()} / 4,000</span><button type="submit" disabled={!canWrite || busy || !draft.trim() || !channelId}>Send to team — no AI</button></div></div>
            {canWrite ? <div id="team-mention-picker" hidden={!showMentions}><label>Mention members (IDs are resolved by the company server)<select multiple value={mentionIds} disabled={busy} onChange={e => setMentionIds(Array.from(e.target.selectedOptions, option => option.value).slice(0, 20))}>{activeMembers.filter(m => m.id !== workspace.me.id).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label><p className="team-muted">Select up to 20 people. Only members with conversation access can be mentioned; the server checks access.</p></div> : <p className="team-muted">Viewer access — you can read but not post, mention or invoke AI.</p>}
          </form>
          {aiAvailable ? <section className="team-ai" id="team-ai-panel" hidden={!aiOpen} aria-label="Explicit AI request"><header><div><p className="team-eyebrow">EXPLICIT CONTEXT ONLY</p><h3>Ask company AI</h3></div><button type="button" onClick={() => setAiOpen(false)}>Hide AI panel</button></header>
            <p>{selected.length} explicitly selected messages. Nothing else is included. Limit: {workspace.ai.dailyAttemptLimit} attempts per member per UTC day, not a monetary budget.</p>
            <form onSubmit={e => { e.preventDefault(); const version = generation.current; run(async () => {
              setReview(null); const result = await api.teamReview(channelId, { prompt, messageIds: selected, ...(threadRoot ? { rootId: threadRoot } : {}), ...(aiRoute ? { route: JSON.parse(aiRoute) } : {}), ...(documents.length ? { documents } : {}) }); if (generation.current === version) { setReview(result); setAiOpen(true) }
            }) }}><label>Your AI prompt<textarea maxLength={4000} required value={prompt} disabled={busy} onChange={e => { setPrompt(e.target.value); setReview(null) }} /></label>
              <label>Company AI model<select value={aiRoute} disabled={busy} onChange={e => { setAiRoute(e.target.value); setReview(null) }}><option value="">Currently selected company model</option>{(workspace.ai.routes ?? []).map(route => <option key={JSON.stringify(route)} value={JSON.stringify(route)}>{route.provider} / {route.model}</option>)}</select></label>
              <label>Reviewed text documents<input type="file" accept=".txt,.md,.csv,.json" multiple disabled={busy} onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; setReview(null); run(() => readDocuments(files)) }} /></label>
              <p className="team-muted">Files are read locally when selected. Clicking “Review exact AI request” sends the selected document text and prompt to your company server to prepare the review. Only final approval sends that reviewed request to the configured AI provider. No PDF/OCR, automatic uploads or tools. The active company provider must match your chosen route.</p>
              {documents.map(doc => <details key={doc.name}><summary>{doc.name} · {doc.text.length} characters</summary><pre>{doc.text}</pre></details>)}
              {documents.length ? <button type="button" disabled={busy} onClick={() => { setDocuments([]); setReview(null) }}>Remove document context</button> : null}
              <button type="submit" disabled={busy || !prompt.trim()}>Review exact AI request</button></form>
            {review ? <div className="team-review" role="region" aria-label="Approve exact AI request"><h4>Review before sending</h4><p>Company route: <strong>{review.route.provider} / {review.route.model}</strong> · Expires {new Date(review.expiresAt).toLocaleTimeString()}</p>
              <pre>{review.prompt}</pre><p>{review.notice}</p><p>This exact prompt and the AI reply will be visible to everyone in this channel. Sensitive content may be refused by the company Core.</p>
              <button type="button" disabled={busy} onClick={() => run(async () => {
                const approved = review, id = channelId; setReview(null)
                await api.teamExecute(id, { approvalId: approved.id, digest: approved.digest, approved: true }); setPrompt(''); setSelected([]); await refreshMessages(id)
              })}>Approve once & send to AI — charges may apply</button>
              <button type="button" disabled={busy} onClick={() => setReview(null)}>Cancel review</button>
            </div> : null}
          </section> : <p className="team-muted">AI is disabled for your membership or not configured by the company. Human chat works independently.</p>}
        </div>
      </div>
      {manager ? <details className="team-settings"><summary>Workspace settings <span>Channels, permissions{owner ? ', invitations & governance' : ''}</span></summary>
      {owner ? <details className="team-admin"><summary>Workspace owner · members, invitations & channels</summary>
        <p>Members start without AI permission. Changing permission revokes their current sessions; send a fresh invitation afterward. Revocation cannot undo messages already read or a paid AI request already sent.</p>
        <form onSubmit={e => { e.preventDefault(); run(async () => { setInviteResult(await api.teamInvite({ name: memberName })); setMemberName(''); await refreshWorkspace() }) }}>
          <label>New member name<input required maxLength={80} value={memberName} onChange={e => setMemberName(e.target.value)} /></label><button disabled={busy}>Create one-use invitation</button>
        </form>
        {inviteResult ? <div className="team-invitation"><p>Share securely with the intended member. One use; expires {new Date(inviteResult.expiresAt).toLocaleString()}.</p><label>Invitation<input readOnly value={inviteResult.invitation} autoComplete="off" /></label><button type="button" onClick={() => setInviteResult(null)}>Hide invitation</button></div> : null}
        <ul>{workspace.members.map(member => <li key={member.id}><strong>{member.name}</strong> · {member.role} · {member.active === false ? 'revoked' : 'active'} · AI {member.ai ? 'allowed' : 'disabled'}
          <button type="button" disabled={busy || member.active === false} onClick={() => run(async () => setInviteResult(await api.teamInvite({ memberId: member.id })))}>New invitation</button>
          {member.role !== 'owner' ? <>
            <label>Role for {member.name}<select value={member.role} disabled={busy} onChange={e => { const role = e.target.value; run(async () => { await api.teamMember(member.id, { role, ai: role === 'viewer' ? false : member.ai, active: member.active !== false }); await refreshWorkspace() }) }}><option value="member">Member</option><option value="admin">Channel admin</option><option value="viewer">Viewer</option></select></label>
            {member.active === false ? <button type="button" disabled={busy} onClick={() => run(async () => { await api.teamMember(member.id, { ai: false, active: true }); await refreshWorkspace() })}>Reactivate membership</button> : null}<button type="button" disabled={busy || member.active === false || member.role === 'viewer'} onClick={() => run(async () => { await api.teamMember(member.id, { ai: member.role !== 'viewer' && !member.ai, active: true }); await refreshWorkspace() })}>{member.ai ? 'Disable AI & revoke sessions' : 'Allow AI & revoke sessions'}</button>
            <button type="button" disabled={busy} onClick={() => run(async () => { await api.teamMember(member.id, { ai: false, active: false }); await refreshWorkspace() })}>Revoke membership</button></> : null}
        </li>)}</ul>
        <form onSubmit={e => { e.preventDefault(); run(async () => { const created = await api.teamChannel({ name: channelName, kind: channelKind, visibility: channelVisibility, memberIds: channelVisibility === 'private' ? channelMembers : [] }); setChannelName(''); setChannelMembers([]); await refreshWorkspace(); setChannelId(created.id) }) }}>
          <label>Channel name<input required maxLength={80} value={channelName} onChange={e => setChannelName(e.target.value)} /></label>
          <label>Channel type<select value={channelKind} onChange={e => setChannelKind(e.target.value)}><option value="human">Human team channel</option><option value="ai">Shared AI conversation</option></select></label>
          <label>Channel visibility<select value={channelVisibility} onChange={e => setChannelVisibility(e.target.value)}><option value="workspace">Workspace — all members</option><option value="private">Private — selected members + owner</option></select></label>
          {channelVisibility === 'private' ? <MemberPicker members={workspace.members} selected={channelMembers} onChange={setChannelMembers} disabled={busy} /> : null}
          <button disabled={busy}>Create channel</button>
        </form>
      </details> : null}
      {manager && !owner ? <form className="team-admin" onSubmit={e => { e.preventDefault(); run(async () => { const created = await api.teamChannel({ name: channelName, kind: channelKind, visibility: channelVisibility, memberIds: channelVisibility === 'private' ? channelMembers : [] }); await refreshWorkspace(); setChannelId(created.id); setChannelName('') }) }}><h3>Create company channel</h3>
        <label>Channel name<input required maxLength={80} value={channelName} onChange={e => setChannelName(e.target.value)} /></label>
        <label>Channel type<select value={channelKind} onChange={e => setChannelKind(e.target.value)}><option value="human">Human</option><option value="ai">Shared AI</option></select></label>
        <label>Channel visibility<select value={channelVisibility} onChange={e => setChannelVisibility(e.target.value)}><option value="workspace">Workspace</option><option value="private">Private</option></select></label>
        {channelVisibility === 'private' ? <MemberPicker members={workspace.members} selected={channelMembers} onChange={setChannelMembers} disabled={busy} /> : null}<button disabled={busy}>Create channel</button>
      </form> : null}
      {owner ? <TeamGovernance onChanged={refreshWorkspace} /> : null}
      </details> : null}
    </>}
  </section>
}


function MemberPicker({ members, selected, onChange, disabled }) {
  return <fieldset className="team-member-picker" disabled={disabled}><legend>Private channel members</legend>
    <p>The company owner always has access. Selected members can read all stored history, including approved AI prompts and replies.</p>
    {members.filter(member => member.role !== 'owner' && member.active !== false).map(member => <label className="team-check" key={member.id}><input type="checkbox" checked={selected.includes(member.id)} onChange={e => onChange(e.target.checked ? [...selected, member.id] : selected.filter(id => id !== member.id))} />{member.name}</label>)}
  </fieldset>
}

function PrivateChannelMembers({ channel, members, busy, onSave }) {
  const [selected, setSelected] = useState(null), [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api.teamChannelAccess(channel.id, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setSelected(value.memberIds) }).catch(e => { if (e.name !== 'AbortError') setError(e.message) })
    return () => controller.abort()
  }, [channel.id])
  return <details className="team-channel-access"><summary>Owner · manage private channel access</summary>
    {error ? <p role="alert">{error}</p> : selected ? <>
      <MemberPicker members={members} selected={selected} onChange={setSelected} disabled={busy} />
      <p>Saving invalidates pending AI approvals. Removed members lose future access, but already-read messages cannot be recalled.</p>
      <button type="button" disabled={busy} onClick={() => onSave(selected)}>Save private channel members</button>
    </> : <p role="status">Loading channel permissions…</p>}
  </details>
}

function initials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toLocaleUpperCase() || '#'
}
function dayKey(at) { return new Date(at).toDateString() }
function dayLabel(at) { return new Date(at).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) }
function roleLabel(role) { return ({ owner: 'Workspace owner', admin: 'Channel admin', member: 'Member', viewer: 'Viewer' })[role] ?? 'Member' }

// Merge only within the current authorized history revision; access/retention/restart resets clear first.
function mergeTimeline(current, incoming) {
  return [...new Map([...current, ...incoming].map(message => [message.id, message])).values()].sort((a, b) => a.id - b.id).slice(-1000)
}
