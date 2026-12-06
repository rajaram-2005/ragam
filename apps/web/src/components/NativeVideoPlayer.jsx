import React, { useEffect, useRef, useState } from 'react'
import { nativeVideoFrames, readNativeVideoResponse } from '../native-video.js'
import { Button } from './ui.jsx'

// Decode only the stored native artifact, never a remote provider URL or a new
// rendering request. Object URLs and active downloads are released on unmount.
export default function NativeVideoPlayer({ url, durationSeconds, fit = 'contain' }) {
  const [clip, setClip] = useState(null), [error, setError] = useState('')
  const [index, setIndex] = useState(0), [playing, setPlaying] = useState(false)
  const clock = useRef(null)
  useEffect(() => {
    let alive = true; const controller = new AbortController(), urls = []
    setClip(null); setError(''); setIndex(0); setPlaying(false)
    ;(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal })
        const decoded = nativeVideoFrames(await readNativeVideoResponse(response), durationSeconds)
        if (!alive) return
        for (const frame of decoded.frames) urls.push(URL.createObjectURL(new Blob([frame], { type: 'image/jpeg' })))
        setClip({ urls, fps: decoded.fps })
      } catch (error) { if (alive) setError(error.message) }
    })()
    return () => { alive = false; controller.abort(); for (const url of urls) URL.revokeObjectURL(url) }
  }, [url, durationSeconds])
  useEffect(() => {
    if (!playing || !clip) return
    let handle
    const start = performance.now(), first = clock.current ?? 0
    const tick = now => {
      const next = first + Math.floor((now - start) * clip.fps / 1000)
      if (next >= clip.urls.length) { setIndex(clip.urls.length - 1); setPlaying(false); return }
      setIndex(next); handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(handle)
  }, [playing, clip])
  if (error) return <div className="studio-playback-error" role="status"><strong>Native preview unavailable</strong><p>{error} No substitute was generated.</p><a href={url} download>Download original video ↗</a></div>
  if (!clip) return <p className="small" role="status">Reading the stored native frames locally…</p>
  return <div className="studio-native-player" aria-label="Native generated video player">
    <img src={clip.urls[index]} alt={`Native generated video frame ${index + 1} of ${clip.urls.length}`} style={{ objectFit: fit }} onError={() => { setPlaying(false); setError('This browser could not decode the stored JPEG frame.') }} />
    <div className="studio-native-controls"><Button type="button" aria-label={playing ? 'Pause native clip' : 'Play native clip'} onClick={() => { clock.current = index === clip.urls.length - 1 ? 0 : index; setPlaying(value => !value) }}>{playing ? 'Pause' : 'Play'}</Button><input type="range" aria-label="Native video frame" min={0} max={clip.urls.length - 1} value={index} onChange={event => { setPlaying(false); setIndex(Number(event.target.value)) }} /><span>{index + 1}/{clip.urls.length} · {((index + 1) / clip.fps).toFixed(2)}s</span></div>
    <span className="studio-native-caption">Original HSG frames · silent clip · no transcoding</span>
  </div>
}
