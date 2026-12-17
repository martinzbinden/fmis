import { useEffect, useRef, useState } from 'react'

// BarcodeDetector fehlt in den DOM-Typen
interface Detector {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>
}
interface DetectorCtor {
  new (opts: { formats: string[] }): Detector
  getSupportedFormats(): Promise<string[]>
}

const MAX_SIDE = 640
const FRAME_MS = 200

/**
 * Kamera-Scanner für den QR-Code der Gerätefreigabe. Liefert nur den gelesenen Text (`onText`); was damit geschieht,
 * entscheidet der Aufrufer. Die Kamera läuft nur, solange der Scanner eingehängt und die Seite sichtbar ist:
 * beim Verstecken, Schliessen und Verlassen wird sie immer gestoppt.
 */
export default function DeviceScanner({ onText }: { onText: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const onTextRef = useRef(onText)
  onTextRef.current = onText
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [problem, setProblem] = useState<string | null>(null)
  const [starting, setStarting] = useState(true)

  useEffect(() => {
    const onVisible = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  useEffect(() => {
    if (!visible) return
    let stopped = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      stopped = true
      if (timer) clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      const el = video.current
      if (el) el.srcObject = null
    }

    void (async () => {
      setProblem(null)
      setStarting(true)
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem('Dieser Browser kann die Kamera hier nicht benutzen. Code unten eintippen.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      } catch {
        if (!stopped) setProblem('Kein Zugriff auf die Kamera. In den Einstellungen des Browsers erlauben, oder den Code unten eintippen.')
        return
      }
      if (stopped) return stop()
      const el = video.current
      if (!el) return stop()
      el.srcObject = stream
      try {
        await el.play()
      } catch {
        // spielt nach dem nächsten Bild
      }
      if (stopped) return
      setStarting(false)

      // Eingebaute Erkennung, wenn sie QR kann; sonst die kleine Bibliothek auf einem verkleinerten Bild
      const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
      let detector: Detector | null = null
      try {
        if (Ctor && (await Ctor.getSupportedFormats()).includes('qr_code')) detector = new Ctor({ formats: ['qr_code'] })
      } catch {
        detector = null
      }
      const decode = detector ? null : (await import('qr/decode.js')).default
      if (stopped) return
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })

      const tick = async () => {
        if (stopped) return
        try {
          if (el.readyState >= 2 && el.videoWidth > 0) {
            let text: string | null = null
            if (detector) {
              text = (await detector.detect(el))[0]?.rawValue ?? null
            } else if (decode && ctx) {
              const k = Math.min(1, MAX_SIDE / Math.max(el.videoWidth, el.videoHeight))
              canvas.width = Math.round(el.videoWidth * k)
              canvas.height = Math.round(el.videoHeight * k)
              ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
              try {
                text = decode({ width: img.width, height: img.height, data: img.data })
              } catch {
                text = null // kein Code im Bild
              }
            }
            if (text && !stopped) onTextRef.current(text)
          }
        } catch {
          // einzelnes Bild nicht lesbar
        }
        if (!stopped) timer = setTimeout(() => void tick(), FRAME_MS)
      }
      void tick()
    })()

    return stop
  }, [visible])

  if (problem) return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{problem}</p>
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={video} muted playsInline className="aspect-square w-full object-cover" aria-label="Kamerabild" />
      {/* Zielrahmen */}
      <div aria-hidden className="pointer-events-none absolute inset-[18%] rounded-2xl border-4 border-white/80" />
      {(starting || !visible) && <p className="absolute inset-x-0 bottom-3 text-center text-sm text-white">{visible ? 'Kamera startet…' : 'Kamera pausiert'}</p>}
    </div>
  )
}
