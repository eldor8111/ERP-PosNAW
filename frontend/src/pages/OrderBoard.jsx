import { useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'

// Fast-food: buyurtma raqami ekrani (/board?t=<token>), televizor uchun. Chapda "Tayyorlanmoqda", o'ngda "Tayyor".
// Yangi raqam tayyor bo'lsa qisqa ovoz chiqadi (brauzer ruxsat bersa). Backend: GET /restaurant/kiosk/board.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8010/api'
const TOKEN_KEY = 'board_token'
const POLL_MS = 4000

function readToken() {
  const fromUrl = new URLSearchParams(window.location.search).get('t')
  if (fromUrl) {
    try { localStorage.setItem(TOKEN_KEY, fromUrl) } catch { /* */ }
    window.history.replaceState(null, '', window.location.pathname)
    return fromUrl
  }
  try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    const ctx = new Ctx()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = 880
    o.connect(g); g.connect(ctx.destination)
    g.gain.setValueAtTime(0.2, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6)
    o.start(); o.stop(ctx.currentTime + 0.6)
  } catch { /* ovoz yo'q */ }
}

export default function OrderBoard() {
  const [token] = useState(readToken)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const seen = useRef(null)

  const load = useCallback(() => {
    if (!token) { setError("Ekran ulanmagan. Menejer Restoran, Planshetlar bo'limida \"Raqam ekrani\" havolasini yaratadi."); return }
    axios.get(`${API_URL}/restaurant/kiosk/board`, { headers: { 'X-Terminal-Token': token }, timeout: 10000 })
      .then(r => {
        const ready = r.data.ready || []
        if (seen.current && ready.some(n => !seen.current.has(n))) beep()
        seen.current = new Set(ready)
        setData(r.data); setError('')
      })
      .catch(err => { if (err?.response?.status === 401) setError("Ekran ulanmagan yoki bekor qilingan.") })
  }, [token])
  useEffect(() => { load(); const p = setInterval(load, POLL_MS); return () => clearInterval(p) }, [load])

  if (error && !data) return <div className="h-screen flex items-center justify-center p-10 text-center text-2xl text-slate-400 bg-slate-900">{error}</div>

  const Col = ({ title, sub, nums, ready }) => (
    <div className="flex-1 flex flex-col min-w-0">
      <div className={`px-8 py-5 ${ready ? 'bg-emerald-600' : 'bg-slate-700'}`}>
        <div className="text-4xl font-bold text-white">{title}</div>
        <div className="text-2xl text-white/80">{sub}</div>
      </div>
      <div className="flex-1 p-6 grid grid-cols-3 xl:grid-cols-4 gap-5 content-start overflow-hidden">
        {(nums || []).map(n => (
          <div key={n} className={`rounded-2xl py-6 text-center font-black tabular-nums ${ready ? 'bg-emerald-500 text-white text-7xl' : 'bg-slate-800 text-slate-100 text-6xl'}`}>{n}</div>
        ))}
      </div>
    </div>
  )

  return (
    <div className="h-screen flex bg-slate-900 select-none cursor-none">
      <Col title="Tayyorlanmoqda" sub="Готовится" nums={data?.preparing} />
      <div className="w-2 bg-slate-950" />
      <Col title="Tayyor" sub="Готово" nums={data?.ready} ready />
    </div>
  )
}
