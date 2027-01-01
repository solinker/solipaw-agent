import type { CSSProperties } from 'react'
import {
  isExpressivePreset,
  type AppearanceMode,
  type AppearancePresetId,
  type ExpressiveAppearancePresetId,
} from '@solipaw/contracts/appearance-preferences'
import { cn } from '@solipaw/ui/lib/utils'
import { useOptionalAppearance } from './appearance-provider'

type BackdropScope = 'chat' | 'preview' | 'thumb'

const SNOW_FLAKES = [
  { x: 6, size: 7, dur: 11, delay: -2.4, drift: 16, opacity: 0.78 },
  { x: 14, size: 4, dur: 15, delay: -7.1, drift: -12, opacity: 0.52 },
  { x: 23, size: 6, dur: 12.5, delay: -4.2, drift: 18, opacity: 0.68 },
  { x: 31, size: 3.5, dur: 16.5, delay: -11.3, drift: -10, opacity: 0.48 },
  { x: 40, size: 8, dur: 10.5, delay: -1.2, drift: 22, opacity: 0.82 },
  { x: 49, size: 4.5, dur: 14, delay: -8.6, drift: -15, opacity: 0.56 },
  { x: 58, size: 6.5, dur: 12, delay: -5.5, drift: 14, opacity: 0.7 },
  { x: 66, size: 3.5, dur: 17, delay: -13.1, drift: -14, opacity: 0.45 },
  { x: 74, size: 7.5, dur: 11.2, delay: -3.7, drift: 19, opacity: 0.76 },
  { x: 82, size: 4, dur: 14.8, delay: -9.8, drift: -11, opacity: 0.54 },
  { x: 90, size: 6, dur: 12.8, delay: -6.2, drift: 15, opacity: 0.66 },
  { x: 95, size: 4.5, dur: 15.5, delay: -10.5, drift: -16, opacity: 0.5 },
] as const

const SAKURA_PETALS = [
  { x: 8, w: 11, h: 7, dur: 12, delay: -1.8, drift: 34, opacity: 0.8 },
  { x: 19, w: 8, h: 5, dur: 15.5, delay: -6.4, drift: 26, opacity: 0.62 },
  { x: 30, w: 12, h: 8, dur: 11.5, delay: -4.1, drift: 42, opacity: 0.82 },
  { x: 43, w: 9, h: 6, dur: 14.2, delay: -9.5, drift: 30, opacity: 0.68 },
  { x: 55, w: 10, h: 7, dur: 12.8, delay: -2.9, drift: 36, opacity: 0.76 },
  { x: 68, w: 8, h: 5.5, dur: 16, delay: -11.2, drift: 28, opacity: 0.58 },
  { x: 79, w: 12, h: 8, dur: 11.8, delay: -5.3, drift: 38, opacity: 0.8 },
  { x: 91, w: 9, h: 6, dur: 14.8, delay: -8.1, drift: 32, opacity: 0.66 },
] as const

const NIGHT_STARS = [
  { x: 12, y: 12, size: 3, delay: -0.6 },
  { x: 27, y: 8, size: 2.5, delay: -2.1 },
  { x: 46, y: 15, size: 3.5, delay: -1.4 },
  { x: 64, y: 9, size: 2.5, delay: -3.2 },
  { x: 78, y: 16, size: 3, delay: -0.9 },
  { x: 89, y: 11, size: 2.5, delay: -2.7 },
] as const

const FIREFLIES = [
  { x: 14, y: 66, size: 6, dur: 6.4, delay: -1.2 },
  { x: 28, y: 42, size: 5, dur: 7.8, delay: -3.5 },
  { x: 44, y: 74, size: 7, dur: 5.8, delay: -2.1 },
  { x: 60, y: 34, size: 5, dur: 8.2, delay: -4.8 },
  { x: 73, y: 62, size: 6.5, dur: 6.9, delay: -0.7 },
  { x: 86, y: 48, size: 5.5, dur: 7.4, delay: -2.9 },
] as const

const PIXEL_CLOUDS = [
  { top: 10, scale: 1, dur: 38, delay: -6 },
  { top: 24, scale: 0.78, dur: 52, delay: -24 },
  { top: 15, scale: 0.65, dur: 45, delay: -37 },
] as const

const AUTUMN_LEAVES = [
  { x: 9, size: 13, dur: 13.5, delay: -2.1, drift: 32, color: '#d94f30', opacity: 0.82 },
  { x: 21, size: 10, dur: 16.2, delay: -7.4, drift: -22, color: '#e68c2e', opacity: 0.68 },
  { x: 35, size: 14, dur: 12.6, delay: -4.8, drift: 38, color: '#c8422b', opacity: 0.78 },
  { x: 48, size: 11, dur: 15.4, delay: -10.3, drift: -26, color: '#e5ac38', opacity: 0.66 },
  { x: 63, size: 13, dur: 13.8, delay: -3.2, drift: 30, color: '#df6434', opacity: 0.8 },
  { x: 76, size: 10, dur: 17.1, delay: -11.9, drift: -20, color: '#e89835', opacity: 0.64 },
  { x: 88, size: 14, dur: 12.9, delay: -6.1, drift: 28, color: '#cf482c', opacity: 0.76 },
] as const

const AUTUMN_EMBERS = [
  { x: 11, y: 74, size: 4.5, dur: 7.2, delay: -1.4 },
  { x: 22, y: 58, size: 3.5, dur: 8.6, delay: -4.2 },
  { x: 78, y: 42, size: 4, dur: 7.8, delay: -2.5 },
  { x: 87, y: 68, size: 5, dur: 6.9, delay: -0.9 },
  { x: 92, y: 34, size: 3.5, dur: 8.1, delay: -5.1 },
] as const

const STARFALL_STARS = [
  { x: 9, y: 14, size: 3.5, delay: -0.4 },
  { x: 19, y: 26, size: 2.5, delay: -1.8 },
  { x: 33, y: 11, size: 3, delay: -2.9 },
  { x: 52, y: 16, size: 2.5, delay: -1.1 },
  { x: 68, y: 10, size: 4, delay: -2.3 },
  { x: 79, y: 22, size: 3, delay: -0.7 },
  { x: 90, y: 15, size: 3.5, delay: -3.1 },
  { x: 85, y: 38, size: 2.5, delay: -1.6 },
] as const

const SHOOTING_STARS = [
  { x: 72, y: 8, len: 76, dur: 9.5, delay: -2.2 },
  { x: 44, y: 5, len: 62, dur: 13.2, delay: -7.8 },
  { x: 90, y: 18, len: 68, dur: 15.8, delay: -11.4 },
] as const

const BAMBOO_LEAVES = [
  { x: 10, w: 15, h: 4.5, dur: 15.5, delay: -2.6, drift: 46, opacity: 0.65 },
  { x: 26, w: 12, h: 3.8, dur: 18.2, delay: -8.1, drift: 38, opacity: 0.52 },
  { x: 46, w: 14, h: 4.2, dur: 16.4, delay: -5.3, drift: 42, opacity: 0.58 },
  { x: 66, w: 11, h: 3.5, dur: 19.4, delay: -12.4, drift: 34, opacity: 0.48 },
  { x: 82, w: 15, h: 4.5, dur: 15.8, delay: -4.1, drift: 44, opacity: 0.6 },
] as const

const CYBER_RAIN = [
  { x: 6, h: 28, dur: 1.9, delay: -0.3, tint: 'cyan', opacity: 0.55 },
  { x: 15, h: 20, dur: 2.4, delay: -1.2, tint: 'cyan', opacity: 0.42 },
  { x: 24, h: 32, dur: 1.75, delay: -0.8, tint: 'pink', opacity: 0.48 },
  { x: 35, h: 22, dur: 2.25, delay: -1.7, tint: 'cyan', opacity: 0.4 },
  { x: 47, h: 26, dur: 2.05, delay: -0.5, tint: 'cyan', opacity: 0.44 },
  { x: 58, h: 30, dur: 1.85, delay: -1.4, tint: 'pink', opacity: 0.46 },
  { x: 69, h: 22, dur: 2.35, delay: -0.9, tint: 'cyan', opacity: 0.42 },
  { x: 80, h: 34, dur: 1.7, delay: -1.5, tint: 'cyan', opacity: 0.54 },
  { x: 91, h: 24, dur: 2.15, delay: -0.6, tint: 'pink', opacity: 0.5 },
] as const

const GOLD_MOTES = [
  { x: 12, y: 24, size: 3.5, dur: 8.4, delay: -1.6 },
  { x: 24, y: 72, size: 3, dur: 9.8, delay: -5.2 },
  { x: 76, y: 18, size: 4, dur: 7.6, delay: -2.8 },
  { x: 86, y: 54, size: 3.5, dur: 9.1, delay: -4.1 },
  { x: 91, y: 80, size: 3, dur: 8.2, delay: -0.9 },
] as const

const BACKDROP_IMAGES: Partial<Record<ExpressiveAppearancePresetId, Record<AppearanceMode, string>>> = {
  snowpaw: {
    light: '/themes/snowpaw-light.webp',
    dark: '/themes/snowpaw-dark.webp',
  },
  sakura: {
    light: '/themes/sakura-light.webp',
    dark: '/themes/sakura-dark.webp',
  },
  autumn: {
    light: '/themes/autumn-light.webp',
    dark: '/themes/autumn-dark.webp',
  },
  starfall: {
    light: '/themes/starfall-light.webp',
    dark: '/themes/starfall-dark.webp',
  },
  inkwash: {
    light: '/themes/inkwash-light.webp',
    dark: '/themes/inkwash-dark.webp',
  },
  cyber: {
    light: '/themes/cyber-light.webp',
    dark: '/themes/cyber-dark.webp',
  },
  obsidian: {
    light: '/themes/obsidian-light.webp',
    dark: '/themes/obsidian-dark.webp',
  },
}

function particleStyle(vars: Record<string, string | number>): CSSProperties {
  return vars as CSSProperties
}

function SnowfallLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const flakes = scope === 'thumb' ? SNOW_FLAKES.slice(0, 4) : scope === 'preview' ? SNOW_FLAKES.slice(0, 7) : SNOW_FLAKES
  const scale = scope === 'thumb' ? 0.55 : scope === 'preview' ? 0.72 : 1
  return (
    <>
      {flakes.map((flake, index) => (
        <span
          key={index}
          className="theme-anim theme-snowflake"
          data-mode={mode}
          style={particleStyle({
            left: `${flake.x}%`,
            width: `${flake.size * scale}px`,
            height: `${flake.size * scale}px`,
            '--snow-dur': `${flake.dur}s`,
            '--snow-delay': `${flake.delay}s`,
            '--snow-drift': `${Math.round(flake.drift * scale)}px`,
            '--snow-opacity': flake.opacity,
          })}
        />
      ))}
      {scope !== 'thumb' ? (
        <svg
          viewBox="0 0 600 64"
          preserveAspectRatio="none"
          className="absolute inset-x-0 bottom-0 h-10 w-full opacity-55"
        >
          <path
            d="M0 44 Q90 22 185 38 T390 34 T600 42 L600 64 L0 64 Z"
            fill={mode === 'dark' ? 'rgba(186, 219, 255, 0.14)' : 'rgba(255, 255, 255, 0.82)'}
          />
          <path
            d="M0 54 Q140 36 290 48 T600 46 L600 64 L0 64 Z"
            fill={mode === 'dark' ? 'rgba(220, 238, 255, 0.1)' : 'rgba(218, 236, 250, 0.65)'}
          />
        </svg>
      ) : null}
    </>
  )
}

function SakuraLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const petals = scope === 'thumb' ? SAKURA_PETALS.slice(0, 4) : scope === 'preview' ? SAKURA_PETALS.slice(0, 6) : SAKURA_PETALS
  const scale = scope === 'thumb' ? 0.55 : scope === 'preview' ? 0.72 : 1
  return (
    <>
      {mode === 'dark' && scope !== 'thumb'
        ? NIGHT_STARS.map((star, index) => (
            <span
              key={`star-${index}`}
              className="theme-anim theme-star"
              style={particleStyle({
                left: `${star.x}%`,
                top: `${star.y}%`,
                width: `${star.size}px`,
                height: `${star.size}px`,
                '--twinkle-delay': `${star.delay}s`,
              })}
            />
          ))
        : null}
      {petals.map((petal, index) => (
        <span
          key={index}
          className="theme-anim theme-petal"
          data-mode={mode}
          style={particleStyle({
            left: `${petal.x}%`,
            width: `${petal.w * scale}px`,
            height: `${petal.h * scale}px`,
            '--petal-dur': `${petal.dur}s`,
            '--petal-delay': `${petal.delay}s`,
            '--petal-drift': `${Math.round(petal.drift * scale)}px`,
            '--petal-opacity': petal.opacity,
          })}
        />
      ))}
    </>
  )
}

function MangaLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  return (
    <>
      <div className="theme-manga-halftone absolute inset-0" data-mode={mode} />
      {isDark ? <div className="theme-manga-scanlines absolute inset-0" /> : null}
      {scope !== 'thumb' ? (
        <>
          <svg
            viewBox="0 0 180 180"
            className={cn(
              'absolute -top-6 -right-6 opacity-45',
              scope === 'preview' ? 'size-24' : 'size-44'
            )}
          >
            <g
              stroke={isDark ? '#22d3ee' : 'var(--brand)'}
              strokeWidth="1.5"
              strokeLinecap="round"
              opacity={isDark ? '0.45' : '0.32'}
            >
              <line x1="180" y1="0" x2="55" y2="30" />
              <line x1="180" y1="0" x2="72" y2="62" />
              <line x1="180" y1="0" x2="96" y2="96" />
              <line x1="180" y1="0" x2="128" y2="122" />
              <line x1="180" y1="0" x2="154" y2="148" />
            </g>
          </svg>
          <svg
            viewBox="0 0 88 88"
            className={cn(
              'theme-anim theme-sticker-bob absolute',
              scope === 'preview' ? 'top-1.5 right-2 size-8 opacity-90' : 'top-5 right-5 size-14 opacity-90'
            )}
            style={particleStyle({ '--bob-delay': '-0.6s' })}
          >
            <path
              d="M44 6 L51 28 L75 24 L58 42 L74 62 L50 56 L44 80 L38 56 L14 62 L30 42 L13 24 L37 28 Z"
              fill={isDark ? '#22d3ee' : '#ffd84d'}
              stroke={isDark ? '#0f0b1a' : '#16161c'}
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <path
              d="M47 26 L36 45 H45 L41 61 L53 42 H44 Z"
              fill={isDark ? '#f43f8e' : '#d63649'}
            />
          </svg>
          {scope === 'chat' ? (
            <svg
              viewBox="0 0 92 44"
              className="theme-anim theme-sticker-bob absolute bottom-28 left-5 h-9 w-20 opacity-75"
              style={particleStyle({ '--bob-delay': '-2.1s' })}
            >
              <rect
                x="5"
                y="5"
                width="80"
                height="32"
                rx="8"
                fill={isDark ? '#f43f8e' : '#16161c'}
                transform="translate(3 3)"
              />
              <rect
                x="5"
                y="5"
                width="80"
                height="32"
                rx="8"
                fill={isDark ? '#1b162d' : '#fffbf0'}
                stroke={isDark ? '#22d3ee' : '#16161c'}
                strokeWidth="2.5"
              />
              <text
                x="45"
                y="26"
                textAnchor="middle"
                fontSize="13"
                fontWeight="900"
                letterSpacing="1"
                fill={isDark ? '#22d3ee' : '#d63649'}
              >
                ZAP!
              </text>
            </svg>
          ) : null}
        </>
      ) : (
        <span
          className="absolute top-1 right-1 size-2 rounded-xs"
          style={{
            background: isDark ? '#22d3ee' : '#ffd84d',
            boxShadow: isDark ? '1px 1px 0 #f43f8e' : '1px 1px 0 #16161c',
          }}
        />
      )}
    </>
  )
}

function PixelCloud({ top, scale, dur, delay }: { top: number; scale: number; dur: number; delay: number }) {
  return (
    <svg
      viewBox="0 0 64 28"
      shapeRendering="crispEdges"
      className="theme-anim theme-pixel-cloud absolute left-0 opacity-75"
      style={particleStyle({
        top: `${top}%`,
        width: `${Math.round(76 * scale)}px`,
        height: `${Math.round(33 * scale)}px`,
        '--cloud-dur': `${dur}s`,
        '--cloud-delay': `${delay}s`,
      })}
    >
      <rect x="16" y="4" width="24" height="4" fill="#ffffff" />
      <rect x="12" y="8" width="36" height="4" fill="#ffffff" />
      <rect x="6" y="12" width="48" height="8" fill="#ffffff" />
      <rect x="10" y="20" width="44" height="4" fill="#d9ebd0" />
    </svg>
  )
}

function MeadowLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  if (scope === 'thumb') {
    return (
      <>
        {isDark ? (
          <>
            <span className="theme-anim theme-firefly" style={particleStyle({ left: '24%', top: '26%', width: '4px', height: '4px', '--ff-dur': '5s', '--ff-delay': '-1s' })} />
            <span className="theme-anim theme-firefly" style={particleStyle({ left: '68%', top: '38%', width: '4px', height: '4px', '--ff-dur': '6s', '--ff-delay': '-2.5s' })} />
          </>
        ) : (
          <svg viewBox="0 0 32 14" shapeRendering="crispEdges" className="absolute top-1.5 right-2 h-3 w-7 opacity-85">
            <rect x="8" y="2" width="14" height="4" fill="#ffffff" />
            <rect x="4" y="6" width="22" height="4" fill="#ffffff" />
          </svg>
        )}
        <div
          className="absolute inset-x-0 bottom-0 h-1.5"
          style={{
            background: isDark
              ? 'repeating-linear-gradient(90deg, #27533b 0 4px, #1d3f2d 4px 8px)'
              : 'repeating-linear-gradient(90deg, #74b85e 0 4px, #8fd072 4px 8px)',
          }}
        />
      </>
    )
  }

  return (
    <>
      {isDark ? (
        <>
          {NIGHT_STARS.map((star, index) => (
            <span
              key={`px-star-${index}`}
              className="theme-anim theme-pixel-star"
              style={particleStyle({
                left: `${star.x}%`,
                top: `${star.y}%`,
                width: `${Math.max(3, Math.round(star.size))}px`,
                height: `${Math.max(3, Math.round(star.size))}px`,
                '--twinkle-delay': `${star.delay}s`,
              })}
            />
          ))}
          {(scope === 'preview' ? FIREFLIES.slice(0, 4) : FIREFLIES).map((fly, index) => (
            <span
              key={`ff-${index}`}
              className="theme-anim theme-firefly"
              style={particleStyle({
                left: `${fly.x}%`,
                top: `${fly.y}%`,
                width: `${scope === 'preview' ? Math.max(4, fly.size - 1) : fly.size}px`,
                height: `${scope === 'preview' ? Math.max(4, fly.size - 1) : fly.size}px`,
                '--ff-dur': `${fly.dur}s`,
                '--ff-delay': `${fly.delay}s`,
              })}
            />
          ))}
        </>
      ) : (
        (scope === 'preview' ? PIXEL_CLOUDS.slice(0, 2) : PIXEL_CLOUDS).map((cloud, index) => (
          <PixelCloud
            key={index}
            top={cloud.top}
            scale={scope === 'preview' ? cloud.scale * 0.62 : cloud.scale}
            dur={cloud.dur}
            delay={cloud.delay}
          />
        ))
      )}
      <svg
        viewBox="0 0 320 36"
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        className={cn('absolute inset-x-0 bottom-0 w-full', scope === 'preview' ? 'h-5 opacity-70' : 'h-8 opacity-65')}
      >
        <rect x="0" y="20" width="320" height="16" fill={isDark ? '#183628' : '#b7db97'} />
        <rect x="0" y="24" width="320" height="12" fill={isDark ? '#142d21' : '#8ec66e'} />
        <rect x="24" y="16" width="24" height="4" fill={isDark ? '#1e4231' : '#a4d383'} />
        <rect x="116" y="14" width="36" height="6" fill={isDark ? '#1e4231' : '#a4d383'} />
        <rect x="232" y="16" width="32" height="4" fill={isDark ? '#1e4231' : '#a4d383'} />
        <rect x="52" y="20" width="4" height="4" fill={isDark ? '#f8e16c' : '#ffef8a'} />
        <rect x="148" y="18" width="4" height="4" fill={isDark ? '#9ef0a8' : '#ff9db8'} />
        <rect x="268" y="20" width="4" height="4" fill={isDark ? '#f8e16c' : '#ffffff'} />
      </svg>
    </>
  )
}

function AutumnLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const leaves = scope === 'thumb' ? AUTUMN_LEAVES.slice(0, 3) : scope === 'preview' ? AUTUMN_LEAVES.slice(0, 5) : AUTUMN_LEAVES
  const scale = scope === 'thumb' ? 0.55 : scope === 'preview' ? 0.72 : 1
  return (
    <>
      {mode === 'dark' && scope !== 'thumb'
        ? (scope === 'preview' ? AUTUMN_EMBERS.slice(0, 3) : AUTUMN_EMBERS).map((ember, index) => (
            <span
              key={`ember-${index}`}
              className="theme-anim theme-ember"
              style={particleStyle({
                left: `${ember.x}%`,
                top: `${ember.y}%`,
                width: `${ember.size}px`,
                height: `${ember.size}px`,
                '--ember-dur': `${ember.dur}s`,
                '--ember-delay': `${ember.delay}s`,
              })}
            />
          ))
        : null}
      {leaves.map((leaf, index) => (
        <svg
          key={index}
          viewBox="0 0 24 24"
          className="theme-anim theme-maple-leaf"
          data-mode={mode}
          style={particleStyle({
            left: `${leaf.x}%`,
            width: `${Math.round(leaf.size * scale)}px`,
            height: `${Math.round(leaf.size * scale)}px`,
            '--leaf-dur': `${leaf.dur}s`,
            '--leaf-delay': `${leaf.delay}s`,
            '--leaf-drift': `${Math.round(leaf.drift * scale)}px`,
            '--leaf-opacity': leaf.opacity,
          })}
        >
          <path
            d="M12 2 L14.4 8.2 L20.5 6.8 L16.2 11.6 L21 15 L14.5 15.2 L13 21.5 L11.5 15.2 L5 15 L9.8 11.6 L5.5 6.8 L11.6 8.2 Z"
            fill={leaf.color}
          />
        </svg>
      ))}
    </>
  )
}

function StarfallLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const stars = scope === 'thumb' ? STARFALL_STARS.slice(0, 4) : scope === 'preview' ? STARFALL_STARS.slice(0, 6) : STARFALL_STARS
  const meteors = scope === 'thumb' ? SHOOTING_STARS.slice(0, 1) : scope === 'preview' ? SHOOTING_STARS.slice(0, 2) : SHOOTING_STARS
  return (
    <>
      {stars.map((star, index) => (
        <span
          key={`sf-star-${index}`}
          className="theme-anim theme-starfall-star"
          data-mode={mode}
          style={particleStyle({
            left: `${star.x}%`,
            top: `${star.y}%`,
            width: `${scope === 'thumb' ? Math.max(2, star.size - 1) : star.size}px`,
            height: `${scope === 'thumb' ? Math.max(2, star.size - 1) : star.size}px`,
            '--twinkle-delay': `${star.delay}s`,
          })}
        />
      ))}
      {meteors.map((meteor, index) => (
        <span
          key={`meteor-${index}`}
          className="theme-anim theme-shooting-star"
          data-mode={mode}
          style={particleStyle({
            left: `${meteor.x}%`,
            top: `${meteor.y}%`,
            width: `${scope === 'thumb' ? 28 : scope === 'preview' ? Math.round(meteor.len * 0.65) : meteor.len}px`,
            '--meteor-dur': `${meteor.dur}s`,
            '--meteor-delay': `${meteor.delay}s`,
          })}
        />
      ))}
      {scope !== 'thumb' ? (
        <svg
          viewBox="0 0 180 180"
          className={cn(
            'theme-anim theme-orbit-slow absolute -top-12 -left-12',
            scope === 'preview' ? 'size-28 opacity-25' : 'size-52 opacity-22'
          )}
        >
          <circle
            cx="90"
            cy="90"
            r="72"
            fill="none"
            stroke={isDark ? '#f4d98c' : '#6c68c4'}
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle
            cx="90"
            cy="90"
            r="50"
            fill="none"
            stroke={isDark ? '#a8b0ff' : '#8580d8'}
            strokeWidth="0.9"
          />
          <circle cx="162" cy="90" r="2.8" fill={isDark ? '#ffe79e' : '#6c68c4'} />
          <circle cx="90" cy="40" r="2.2" fill={isDark ? '#b8c0ff' : '#8580d8'} />
        </svg>
      ) : null}
    </>
  )
}

function InkwashLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const leaves = scope === 'thumb' ? BAMBOO_LEAVES.slice(0, 2) : scope === 'preview' ? BAMBOO_LEAVES.slice(0, 3) : BAMBOO_LEAVES
  const scale = scope === 'thumb' ? 0.55 : scope === 'preview' ? 0.72 : 1
  return (
    <>
      {leaves.map((leaf, index) => (
        <span
          key={index}
          className="theme-anim theme-bamboo-leaf"
          data-mode={mode}
          style={particleStyle({
            left: `${leaf.x}%`,
            width: `${Math.round(leaf.w * scale)}px`,
            height: `${Math.max(2.5, leaf.h * scale)}px`,
            '--bamboo-dur': `${leaf.dur}s`,
            '--bamboo-delay': `${leaf.delay}s`,
            '--bamboo-drift': `${Math.round(leaf.drift * scale)}px`,
            '--bamboo-opacity': leaf.opacity,
          })}
        />
      ))}
      {scope !== 'thumb' ? (
        <>
          <div
            className={cn(
              'theme-anim theme-ink-mist absolute inset-x-[-18%] bottom-2 rounded-full blur-xl',
              scope === 'preview' ? 'h-8' : 'h-14'
            )}
            style={particleStyle({
              background: isDark
                ? 'radial-gradient(ellipse 65% 100% at 50% 60%, rgba(74, 158, 138, 0.2), transparent 72%)'
                : 'radial-gradient(ellipse 65% 100% at 50% 60%, rgba(255, 255, 255, 0.85), rgba(210, 232, 223, 0.35) 55%, transparent 78%)',
              '--mist-dur': '26s',
              '--mist-delay': '-4s',
            })}
          />
          <div
            className={cn(
              'theme-anim theme-ink-mist absolute inset-x-[-15%] bottom-8 rounded-full blur-2xl',
              scope === 'preview' ? 'h-6' : 'h-12'
            )}
            style={particleStyle({
              background: isDark
                ? 'radial-gradient(ellipse 55% 100% at 45% 50%, rgba(164, 212, 198, 0.14), transparent 70%)'
                : 'radial-gradient(ellipse 55% 100% at 55% 50%, rgba(190, 220, 208, 0.42), transparent 72%)',
              '--mist-dur': '34s',
              '--mist-delay': '-16s',
            })}
          />
        </>
      ) : null}
    </>
  )
}

function CyberLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const drops = scope === 'thumb' ? CYBER_RAIN.slice(0, 4) : scope === 'preview' ? CYBER_RAIN.slice(0, 6) : CYBER_RAIN
  const scale = scope === 'thumb' ? 0.5 : scope === 'preview' ? 0.7 : 1
  return (
    <>
      {drops.map((drop, index) => (
        <span
          key={index}
          className="theme-anim theme-rain-streak"
          data-mode={mode}
          data-tint={drop.tint}
          style={particleStyle({
            left: `${drop.x}%`,
            height: `${Math.round(drop.h * scale)}px`,
            '--rain-dur': `${drop.dur}s`,
            '--rain-delay': `${drop.delay}s`,
            '--rain-opacity': drop.opacity,
          })}
        />
      ))}
      {scope !== 'thumb' ? (
        <>
          <div
            className={cn(
              'absolute top-3 left-3 border-t border-l',
              scope === 'preview' ? 'size-3' : 'size-5'
            )}
            style={{ borderColor: isDark ? 'rgba(34, 211, 238, 0.35)' : 'rgba(11, 125, 148, 0.25)' }}
          />
          <div
            className={cn(
              'absolute top-3 right-3 border-t border-r',
              scope === 'preview' ? 'size-3' : 'size-5'
            )}
            style={{ borderColor: isDark ? 'rgba(244, 63, 142, 0.35)' : 'rgba(11, 125, 148, 0.25)' }}
          />
          {isDark ? (
            <div
              className="absolute inset-x-0 bottom-0 h-16 opacity-35"
              style={{
                background:
                  'linear-gradient(180deg, transparent 0%, rgba(34, 211, 238, 0.08) 55%, rgba(244, 63, 142, 0.14) 100%)',
              }}
            />
          ) : null}
        </>
      ) : null}
    </>
  )
}

function TerminalLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const accent = isDark ? '#18e07c' : '#007a3d'
  return (
    <>
      <div className="theme-terminal-grid absolute inset-0" data-mode={mode} />
      {isDark ? <div className="theme-terminal-scanlines absolute inset-0" /> : null}
      {scope !== 'thumb' ? (
        <>
          <div className="theme-anim theme-terminal-sweep absolute inset-x-0 h-16" data-mode={mode} />
          <div
            className={cn(
              'absolute top-2.5 left-2.5 border-t-2 border-l-2',
              scope === 'preview' ? 'size-3' : 'size-4.5'
            )}
            style={{ borderColor: accent, opacity: isDark ? 0.55 : 0.42 }}
          />
          <div
            className={cn(
              'absolute top-2.5 right-2.5 border-t-2 border-r-2',
              scope === 'preview' ? 'size-3' : 'size-4.5'
            )}
            style={{ borderColor: accent, opacity: isDark ? 0.55 : 0.42 }}
          />
          <div
            className={cn(
              'absolute bottom-2.5 left-2.5 border-b-2 border-l-2',
              scope === 'preview' ? 'size-3' : 'size-4.5'
            )}
            style={{ borderColor: accent, opacity: isDark ? 0.55 : 0.42 }}
          />
          <div
            className={cn(
              'absolute right-2.5 bottom-2.5 border-r-2 border-b-2',
              scope === 'preview' ? 'size-3' : 'size-4.5'
            )}
            style={{ borderColor: accent, opacity: isDark ? 0.55 : 0.42 }}
          />
          <div className={cn('absolute flex items-center gap-1', scope === 'preview' ? 'top-3 right-5' : 'top-4 right-7')}>
            <span
              className="theme-anim theme-terminal-blink inline-block size-1.5"
              style={{ background: accent, boxShadow: isDark ? '0 0 6px #18e07c' : 'none' }}
            />
            <span className="inline-block h-0.5 w-4" style={{ background: accent, opacity: 0.45 }} />
          </div>
        </>
      ) : (
        <span
          className="theme-anim theme-terminal-blink absolute top-1 left-1 size-1.5"
          style={{ background: accent }}
        />
      )}
    </>
  )
}

function BlueprintLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const line = isDark ? '#5aa9ff' : '#0052cc'
  return (
    <>
      <div className="theme-blueprint-grid absolute inset-0" data-mode={mode} />
      {scope !== 'thumb' ? (
        <>
          <svg
            viewBox="0 0 220 220"
            className={cn(
              'theme-anim theme-orbit-slow absolute -top-14 -right-14',
              scope === 'preview' ? 'size-28 opacity-30' : 'size-52 opacity-26'
            )}
          >
            <circle cx="110" cy="110" r="88" fill="none" stroke={line} strokeWidth="1" strokeDasharray="6 4" />
            <circle cx="110" cy="110" r="62" fill="none" stroke={line} strokeWidth="1" />
            <polygon points="110,48 164,110 110,172 56,110" fill="none" stroke={line} strokeWidth="0.9" />
            <line x1="110" y1="14" x2="110" y2="206" stroke={line} strokeWidth="0.7" strokeDasharray="3 5" />
            <line x1="14" y1="110" x2="206" y2="110" stroke={line} strokeWidth="0.7" strokeDasharray="3 5" />
            <circle cx="198" cy="110" r="2.8" fill={line} />
          </svg>
          <svg
            viewBox="0 0 320 14"
            preserveAspectRatio="none"
            className="absolute inset-x-0 bottom-0 h-3 w-full opacity-35"
          >
            <line x1="0" y1="13" x2="320" y2="13" stroke={line} strokeWidth="1" />
            {Array.from({ length: 33 }, (_, i) => (
              <line
                key={i}
                x1={i * 10}
                y1={i % 4 === 0 ? 4 : 8}
                x2={i * 10}
                y2="13"
                stroke={line}
                strokeWidth={i % 4 === 0 ? '1.1' : '0.7'}
              />
            ))}
          </svg>
        </>
      ) : (
        <span
          className="absolute right-1.5 bottom-1.5 size-3 rounded-full border border-dashed"
          style={{ borderColor: line, opacity: 0.65 }}
        />
      )}
    </>
  )
}

function BauhausLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const red = '#d9261c'
  const blue = isDark ? '#3b74ff' : '#1546c7'
  const yellow = '#f5c400'
  const rule = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(10, 10, 10, 0.12)'
  if (scope === 'thumb') {
    return (
      <div className="absolute inset-y-0 right-0 flex w-1.5 flex-col">
        <span className="flex-1" style={{ background: red }} />
        <span className="flex-1" style={{ background: yellow }} />
        <span className="flex-1" style={{ background: blue }} />
      </div>
    )
  }
  return (
    <>
      <div className="theme-bauhaus-grid absolute inset-0" data-mode={mode} />
      {/* 右上角包豪斯三原色几何构图 */}
      <svg
        viewBox="0 0 180 180"
        className={cn(
          'absolute top-0 right-0',
          scope === 'preview' ? 'size-24 opacity-85' : 'size-44 opacity-80'
        )}
      >
        <line x1="20" y1="0" x2="180" y2="160" stroke={rule} strokeWidth="1.5" />
        <path d="M180 0 L180 76 A76 76 0 0 1 104 0 Z" fill={red} opacity={isDark ? '0.88' : '0.92'} />
        <rect x="74" y="14" width="20" height="20" fill={yellow} className="theme-anim theme-bauhaus-shift" />
        <circle cx="144" cy="96" r="10" fill={blue} opacity="0.9" />
      </svg>
      {/* 左下角极简几何圆弧 */}
      <svg
        viewBox="0 0 160 120"
        className={cn(
          'absolute bottom-0 left-0',
          scope === 'preview' ? 'h-16 w-22 opacity-80' : 'h-28 w-40 opacity-75'
        )}
      >
        <path d="M0 120 L0 56 A64 64 0 0 1 64 120 Z" fill={blue} opacity={isDark ? '0.78' : '0.82'} />
        <circle cx="64" cy="100" r="14" fill="none" stroke={yellow} strokeWidth="3.5" />
        <rect x="0" y="34" width="12" height="12" fill={red} />
      </svg>
    </>
  )
}

function ObsidianLayer({ mode, scope }: { mode: AppearanceMode; scope: BackdropScope }) {
  const isDark = mode === 'dark'
  const gold = isDark ? 'rgba(245, 184, 46, 0.5)' : 'rgba(166, 99, 0, 0.35)'
  const motes = scope === 'thumb' ? GOLD_MOTES.slice(0, 2) : scope === 'preview' ? GOLD_MOTES.slice(0, 3) : GOLD_MOTES
  return (
    <>
      {motes.map((mote, index) => (
        <span
          key={`gold-${index}`}
          className="theme-anim theme-gold-mote"
          data-mode={mode}
          style={particleStyle({
            left: `${mote.x}%`,
            top: `${mote.y}%`,
            width: `${scope === 'thumb' ? 2.5 : mote.size}px`,
            height: `${scope === 'thumb' ? 2.5 : mote.size}px`,
            '--mote-dur': `${mote.dur}s`,
            '--mote-delay': `${mote.delay}s`,
          })}
        />
      ))}
      {scope !== 'thumb' ? (
        <>
          <div
            className="absolute inset-x-0 top-0 h-px"
            style={{
              background: `linear-gradient(90deg, transparent 8%, ${gold} 50%, transparent 92%)`,
            }}
          />
          <div
            className="absolute inset-x-0 bottom-0 h-px"
            style={{
              background: `linear-gradient(90deg, transparent 15%, ${gold} 50%, transparent 85%)`,
            }}
          />
        </>
      ) : null}
    </>
  )
}

/**
 * 特色主题的背景图层（插画底景 + 护眼柔雾罩 + 纯 CSS 粒子/卡通环境装饰）。
 * 全部是 `pointer-events-none` 与 `aria-hidden`，不阻挡滚动与点击，且随「减少动画」自动停帧。
 */
export function ThemeBackdrop({
  preset,
  mode,
  scope = 'chat',
  className,
}: {
  preset?: AppearancePresetId
  mode?: AppearanceMode
  scope?: BackdropScope
  className?: string
}) {
  const appearance = useOptionalAppearance()
  const activePreset = preset ?? appearance?.preferences.preset ?? 'sand'
  const activeMode = mode ?? appearance?.resolvedMode ?? 'light'
  if (!isExpressivePreset(activePreset)) return null

  const image = BACKDROP_IMAGES[activePreset]?.[activeMode]

  return (
    <div
      aria-hidden="true"
      data-theme-backdrop={activePreset}
      data-theme-scope={scope}
      className={cn('pointer-events-none absolute inset-0 overflow-hidden select-none', className)}
    >
      {image ? (
        <>
          <div
            className="absolute inset-0 bg-cover bg-center bg-no-repeat transition-opacity duration-300"
            style={{
              backgroundImage: `url('${image}')`,
              opacity: scope === 'thumb' ? 0.58 : activeMode === 'dark' ? 0.42 : 0.48,
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                scope === 'thumb'
                  ? 'linear-gradient(180deg, color-mix(in srgb, var(--background) 28%, transparent), color-mix(in srgb, var(--background) 44%, transparent))'
                  : 'radial-gradient(ellipse 72% 68% at 50% 48%, color-mix(in srgb, var(--background) 82%, transparent) 0%, color-mix(in srgb, var(--background) 46%, transparent) 72%, color-mix(in srgb, var(--background) 22%, transparent) 100%)',
            }}
          />
        </>
      ) : null}

      {activePreset === 'snowpaw' ? <SnowfallLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'sakura' ? <SakuraLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'autumn' ? <AutumnLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'starfall' ? <StarfallLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'inkwash' ? <InkwashLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'cyber' ? <CyberLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'manga' ? <MangaLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'meadow' ? <MeadowLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'terminal' ? <TerminalLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'blueprint' ? <BlueprintLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'bauhaus' ? <BauhausLayer mode={activeMode} scope={scope} /> : null}
      {activePreset === 'obsidian' ? <ObsidianLayer mode={activeMode} scope={scope} /> : null}
    </div>
  )
}
