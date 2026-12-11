import React, { useCallback, useEffect, useState, lazy, Suspense } from 'react'
import { api } from './api.js'
import { Shell } from './components/Shell.jsx'
import { AREAS } from './areas.js'
import { Banner } from './components/ui.jsx'
import ProviderConnectionCenter from './components/ProviderConnectionCenter.jsx'
import ProviderSettings from './components/ProviderSettings.jsx'
import ProfileSettings from './components/ProfileSettings.jsx'
import { readProfile, writeProfile } from './profile.js'
import ChatArea from './areas/ChatArea.jsx'
import WorkspaceOptions from './components/WorkspaceOptions.jsx'
const EnquiryAssistant = lazy(() => import('./components/EnquiryAssistant.jsx'))
import { readWorkspaceOptions, writeWorkspaceOptions } from './workspace-options.js'
const TeamChat = lazy(() => import('./components/TeamChat.jsx'))
const ImageArea = lazy(() => import('./areas/ImageArea.jsx'))
const VideoArea = lazy(() => import('./areas/VideoArea.jsx'))
import PluginsArea from './areas/PluginsArea.jsx'
import McpArea from './areas/McpArea.jsx'
import { readIndustryMode, writeIndustryMode } from './industry-operations.js'
import { ThemeProvider } from './components/ThemeProvider.jsx'

// Five workspace areas, addressed by hash. No account or deployment-mode switch.
const hash = () => globalThis.location?.hash ?? ''
const currentArea = () => AREAS.find((area) => `#/${area.id}` === hash())?.id ?? 'chat'
const goTo = (target) => { if (globalThis.location) globalThis.location.hash = target }

export default function App() {
  return (
    <ThemeProvider>
      <PersonalWorkspace />
    </ThemeProvider>
  )
}

function PersonalWorkspace() {
  const [account, setAccount] = useState(null), [checking, setChecking] = useState(true)
  const [active, setActive] = useState(currentArea), [settings, setSettings] = useState(() => typeof window !== 'undefined' && window.location.hash === '#provider-authorization-saved'), [profileOpen, setProfileOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [profile, setProfile] = useState(readProfile)
  const [industryMode, setIndustryMode] = useState(readIndustryMode)
  const [industryPrompt, setIndustryPrompt] = useState('')
  const [readiness, setReadiness] = useState(null), [provider, setProvider] = useState(null), [error, setError] = useState(null)

  const refresh = useCallback(async () => {
    try { const [r, p] = await Promise.all([api.ready(), api.provider()]); setReadiness(r); setProvider(p); setError(null) }
    catch (e) { setError(e) }
  }, [])

  useEffect(() => {
    api.auth()
      .then((status) => {
        if (status.mode !== 'local' || !status.account) throw Error('This UI requires a personal self-host workspace. Start Ragam on this computer.')
        setAccount(status.account)
      })
      .catch(setError)
      .finally(() => setChecking(false))
  }, [])

  useEffect(() => {
    const change = () => setActive(currentArea())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => { if (!account) return; refresh(); const id = setInterval(refresh, 20000); return () => clearInterval(id) }, [account, refresh])

  const [chatMode, setChatMode] = useState('personal')
  const [workspaceOptions, setWorkspaceOptions] = useState(readWorkspaceOptions)
  const saveWorkspaceOptions = (next) => {
    const saved = writeWorkspaceOptions(next)
    setWorkspaceOptions(saved)
    if (!saved.companyEnabled) setChatMode('personal')
  }

  if (checking) return <main className="workspace-loading" aria-busy="true" aria-live="polite">
    <span className="workspace-loading-mark" aria-hidden="true">R</span>
    <p>Opening your local workspace…</p>
  </main>

  if (!account) return <main className="workspace-unavailable" role="alert">
    <h1>Workspace unavailable</h1>
    <p>{error?.message ?? 'Start your personal Ragam installation on this computer, then reload this page.'}</p>
    <button type="button" onClick={() => globalThis.location?.reload()}>Retry</button>
  </main>

  const area = AREAS.find((a) => a.id === active) ?? AREAS[0]
  const changeIndustryMode = (enabled) => setIndustryMode(writeIndustryMode(enabled))
  const startIndustryTask = (taskPrompt) => {
    changeIndustryMode(true)
    setIndustryPrompt(taskPrompt)
    setActive('chat')
    goTo('#/chat')
  }
  const shared = {
    provider, readiness, refreshReadiness: refresh, onSettings: id => setSettings(typeof id === 'string' ? { providerId: id } : true), onProfile: () => setProfileOpen(true), profile, account,
    industryMode, industryPrompt, onIndustryPromptConsumed: () => setIndustryPrompt(''),
  }
  const updateProfile = (next) => setProfile(writeProfile(next))
  return <Shell
    active={area.id}
    onSelect={(id) => { setActive(id); goTo(`#/${id}`) }}
    readiness={readiness}
    readinessError={error}
    title={area.label}
    subtitle="Your device. Your data. Your chosen connectors."
    account={account}
    onSettings={() => setSettings(true)}
    onProfile={() => setProfileOpen(true)}
    industryMode={industryMode}
    onHelp={() => setHelpOpen(true)}
    onIndustryModeChange={changeIndustryMode}
    onStartIndustryTask={startIndustryTask}
  >
    {error ? <Banner tone="bad" title={error.message} /> : null}
    {area.id === 'chat' ? <>
      <WorkspaceOptions value={workspaceOptions} onSave={saveWorkspaceOptions} />
      {workspaceOptions.companyEnabled ? <div className="chat-workspace-switch" role="group" aria-label="Chat workspace">
        <button type="button" aria-pressed={chatMode === 'personal'} onClick={() => setChatMode('personal')}>Personal chat</button>
        <button type="button" aria-pressed={chatMode === 'company'} onClick={() => setChatMode('company')}>Shared-company connector</button>
        <span>Optional separate server. Not required for private use.</span>
      </div> : null}
      {!workspaceOptions.companyEnabled || chatMode === 'personal' ? <ChatArea {...shared} /> : <Suspense fallback={<p role="status">Opening company workspace…</p>}><TeamChat /></Suspense>}
    </> : null}
    {area.id === 'image' ? <Suspense fallback={<p role="status">Loading Image Studio…</p>}><ImageArea {...shared} /></Suspense> : null}
    {area.id === 'video' ? <Suspense fallback={<p role="status">Loading Video Studio…</p>}><VideoArea {...shared} /></Suspense> : null}
    {area.id === 'plugins' ? <PluginsArea {...shared} /> : null}
    {area.id === 'mcp' ? <McpArea {...shared} /> : null}
    {settings === 'advanced' ? <ProviderSettings account={account} onClose={() => setSettings(true)} onChanged={refresh} /> : settings ? <ProviderConnectionCenter initialProviderId={settings?.providerId ?? null} account={account} onClose={() => setSettings(false)} onChanged={refresh} onAdvanced={() => setSettings('advanced')} /> : null}
    {helpOpen ? <Suspense fallback={<p role="status">Opening help…</p>}><EnquiryAssistant contactUsername={workspaceOptions.telegram} onClose={() => setHelpOpen(false)} /></Suspense> : null}
    {profileOpen ? <ProfileSettings profile={profile} onSave={updateProfile} onClose={() => setProfileOpen(false)} /> : null}
  </Shell>
}
