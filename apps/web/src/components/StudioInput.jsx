import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { readStudioAsset, STUDIO_ASSET_LIMITS, studioAnalysisRequest, studioBriefCanApply } from '../studio-input.js'
import { chatFailureAdvice } from '../chat-workflow.js'
import { Button, Field, Note, Disclosure } from './ui.jsx'

export default function StudioInput({ kind, provider, onApply, onSettings, generationBusy = false, onAnalysisComplete }) {
  const [assets, setAssets] = useState([]), [selected, setSelected] = useState([])
  const [goal, setGoal] = useState(''), [model, setModel] = useState(''), [brief, setBrief] = useState('')
  const [approval, setApproval] = useState(null), [sensitive, setSensitive] = useState(false)
  const [busy, setBusy] = useState(false), [reading, setReading] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [evidence, setEvidence] = useState(null)
  const input = useRef(null), controller = useRef(null), ingesting = useRef(false), mounted = useRef(true)
  const activeAssets = assets.filter(asset => selected.includes(asset.id))
  const review = useMemo(() => ({}), [assets, selected, goal, model, sensitive, provider?.kind, provider?.revision, provider?.baseUrl, provider?.configured, kind])
  const approved = approval === review
  useEffect(() => { setApproval(null) }, [review])
  useEffect(() => { setModel(''); setSensitive(false) }, [provider?.kind])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort() } }, [])
  const addFiles = async files => {
    if (controller.current || ingesting.current) return
    const list = Array.from(files ?? [])
    if (list.length + assets.length > STUDIO_ASSET_LIMITS.files) { setError('Keep at most three assets in the tray. Remove an asset before adding more.'); return }
    ingesting.current = true; setReading(true); setError(''); setNotice('')
    try {
      const additions = []
      for (const file of list) {
        const asset = await readStudioAsset(file)
        additions.push({ ...asset, id: globalThis.crypto?.randomUUID?.() ?? `asset-${Date.now()}-${additions.length}` })
      }
      const next = [...assets, ...additions]
      if (next.filter(asset => asset.data).reduce((sum, asset) => sum + asset.size, 0) > STUDIO_ASSET_LIMITS.mediaBytesTotal
        || next.reduce((sum, asset) => sum + (asset.text?.length ?? 0), 0) > STUDIO_ASSET_LIMITS.charsTotal) throw Error('Asset tray exceeds 5 MiB binary or 80,000 extracted-text characters. No new assets were added.')
      if (mounted.current) { setAssets(next); setSelected(previous => [...previous, ...additions.map(asset => asset.id)]); setNotice('Assets read in this browser. Nothing was uploaded or analysed.') }
    } catch (error) { if (mounted.current) setError(error.message) }
    finally { ingesting.current = false; if (mounted.current) setReading(false) }
  }
  const analyse = async () => {
    if (controller.current || ingesting.current) return
    let body
    try { body = studioAnalysisRequest({ kind, assets: activeAssets, goal, provider, model, confirmed: approved, allowSensitive: sensitive }) }
    catch (error) { setError(error.message); return }
    const current = new AbortController(); controller.current = current
    setBusy(true); setError(''); setNotice(''); setApproval(null)
    try {
      const result = await api.chat(body, { signal: current.signal })
      current.signal.throwIfAborted()
      if (typeof result.text !== 'string' || !result.text.trim()) throw Error('No brief was returned.')
      if (mounted.current) {
        setBrief(result.text); setEvidence({ provider: result.provider, model: result.modelId, assets: activeAssets.map(asset => asset.name) })
        setNotice('Analysis finished. Review and edit the untrusted brief, then explicitly copy it to generation. No generation was started.')
        onAnalysisComplete?.()
      }
    } catch (error) {
      if (mounted.current) { const advice = chatFailureAdvice(error, { stopped: current.signal.aborted }); setError(`${advice.message} ${advice.recovery}`) }
    } finally { controller.current = null; if (mounted.current) { setBusy(false); setApproval(null); setSensitive(false) } }
  }
  return <section className="studio-input studio-card" aria-label={`${kind} unified input`}>
    <div className="studio-section-heading"><span className="studio-step">01</span><div><h2>One input. A clear direction.</h2><p>References → reviewed brief → separate generation</p></div></div>
    <input ref={input} type="file" multiple accept=".txt,.md,.csv,.json,.log,.pdf,.jpg,.jpeg,.png,.webp,.gif,.wav,.mp3,.m4a,.ogg,.flac,.mp4,.webm" aria-label={`${kind} studio assets`} disabled={busy || reading} className="studio-file-input" onChange={event => { void addFiles(event.target.files); event.target.value = '' }} />
    <button type="button" className="studio-drop" aria-label="Add studio references" disabled={busy || reading} onClick={() => input.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void addFiles(event.dataTransfer.files) }}>
      <span aria-hidden="true">+</span><strong>{reading ? 'Reading locally…' : 'Drop your references here'}</strong><small>Text · PDF · Image · Audio · Video</small>
    </button>
    <Note terse="Up to 3 assets · 3 MiB each." label="Limits" detail="3 assets · media/PDF up to 3 MiB each · 5 MiB total binary. Text up to 200 KiB each. Scanned PDFs need OCR, which is not included. Unsupported formats are refused, not understood." />
    {assets.length ? <ul className="studio-assets">{assets.map(asset => <li key={asset.id}>
      <label><input type="checkbox" disabled={busy || reading} checked={selected.includes(asset.id)} onChange={event => setSelected(previous => event.target.checked ? [...previous, asset.id] : previous.filter(id => id !== asset.id))} /><span><strong>{asset.name}</strong><small>{asset.kind.toUpperCase()} · {asset.size.toLocaleString()} bytes</small></span></label>
      {asset.kind === 'image' ? <img src={`data:${asset.mimeType};base64,${asset.data}`} alt={`Local reference ${asset.name}`} /> : null}
      {asset.kind === 'audio' ? <audio controls preload="none" src={`data:${asset.mimeType};base64,${asset.data}`} /> : null}
      {asset.kind === 'video' ? <video controls preload="metadata" src={`data:${asset.mimeType};base64,${asset.data}`} /> : null}
      {asset.text ? <details><summary>Inspect extracted text</summary><pre className="code">{asset.text}</pre></details> : null}
      <Button type="button" className="ghost small" disabled={busy || reading} onClick={() => { setAssets(previous => previous.filter(item => item.id !== asset.id)); setSelected(previous => previous.filter(id => id !== asset.id)) }}>Remove reference</Button>
    </li>)}</ul> : null}
    <details className="studio-analysis" open={assets.length > 0}>
      <summary>Analyse references into a production brief</summary>
      <p className="small">Uses your active Chat connector, separately from the generation provider: <strong>{provider?.name || 'not configured'}</strong>. Wire input types: {(provider?.chatInputKinds ?? []).join(', ') || 'text only'}. Actual model support may be unknown; refusal never switches providers.</p>
      <Button type="button" className="ghost small" disabled={busy} onClick={() => onSettings?.()}>Configure analysis connector</Button>
      <Field label="Exact analysis model"><select className="select" aria-label="Exact analysis model" value={model} disabled={busy} onChange={event => setModel(event.target.value)}><option value="">Choose a listed Chat model</option>{(provider?.models ?? []).map(id => <option key={id} value={id}>{id}</option>)}</select></Field>
      <Field label="Creative direction"><textarea className="textarea" aria-label="Analysis creative direction" value={goal} disabled={busy} maxLength={1000} onChange={event => setGoal(event.target.value)} placeholder="What should these references help you create?" /></Field>
      <label className="checkbox"><input type="checkbox" checked={sensitive} disabled={busy} onChange={event => setSensitive(event.target.checked)} />Separately authorise sensitive selected reference content for this analysis only.</label>
      <label className="checkbox"><input type="checkbox" aria-label="Approve studio analysis transfer" checked={approved} disabled={busy || !provider?.configured || !model || !activeAssets.length} onChange={event => setApproval(event.target.checked ? review : null)} />I approve sending the {activeAssets.length} selected assets and direction to {provider?.name || 'the active Chat connector'}, endpoint {provider?.baseUrl || 'not configured'}, exact model {model || 'not selected'}, for one analysis. Charges and provider retention may apply; cost is unknown.</label>
      <div className="row"><Button type="button" variant="primary" disabled={busy || reading || !approved} onClick={analyse}>Analyse selected references</Button>{busy ? <Button type="button" variant="danger" onClick={() => controller.current?.abort()}>Stop analysis</Button> : null}</div>
      <Note terse="Temporary. Nothing sent on selection." label="Details" detail="The tray is temporary and clears when you leave this Studio. No files are sent on selection. No tools/search/memory are enabled for analysis. Stopping cannot undo a provider transfer or guarantee no charge. Only a reviewed text brief—not original media—is passed to generation." />
    </details>
    {error ? <p className="studio-error" role="alert">{error}</p> : null}
    {notice ? <p className="small" role="status">{notice}</p> : null}
    {evidence ? <div className="studio-brief"><span className="studio-eyebrow">02 / REVIEW THE BRIEF</span><p className="small">Returned by {evidence.provider} · {evidence.model}. Sources: {evidence.assets.join(', ')}. Untrusted generated text; inspect every instruction.</p><textarea className="textarea" aria-label="Reviewed studio brief" value={brief} disabled={busy} onChange={event => setBrief(event.target.value)} rows={8} /><p className="small">{brief.length}/4000 characters. This is interpretation, not image-to-image editing, pixel conditioning or native HSG media understanding.</p><Button type="button" disabled={busy || generationBusy || !studioBriefCanApply(brief)} onClick={() => { onApply?.(brief.trim()); setNotice('Reviewed brief copied to the generation prompt. Review its separate route and approval, then generate explicitly.') }}>Use reviewed brief in generation</Button></div> : null}
  </section>
}
