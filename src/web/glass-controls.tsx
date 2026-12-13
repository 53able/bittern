import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { GlassButton } from './liquid-glass/glass-button.js'
import { GlassLayer } from './liquid-glass/glass-layer.js'

export const GlassReady = createContext(false)

export function useGlassAfterPaint(ready: boolean) {
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (!ready) return
    // Paint the controls and task snapshot before WebGL compiles the shader.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setAnimate(true))
    })
    return () => cancelAnimationFrame(frame)
  }, [ready])
  return animate
}

export function ActionButton(props: ComponentProps<'button'>) {
  const animate = useContext(GlassReady)
  return <GlassButton asChild material="tinted" pull={false} animate={animate}>
    <button {...props}/>
  </GlassButton>
}

export function FieldSurface({ children, className = '' }: { children: ReactNode; className?: string }) {
  const animate = useContext(GlassReady)
  return <span className={`glass-field ${className}`} data-glass-host="">
    {animate && <GlassLayer material="tinted" swell={false} />}
    {children}
  </span>
}
