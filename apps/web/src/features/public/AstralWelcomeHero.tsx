import { ZazuCompanion } from '@fun-code/ui';
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';

export const ASTRAL_MENTOR_COMMENTS = [
  'Hey coder! Zazu is here. Ready to create something amazing today?',
  'Scroll down to see what awaits in your workspace.',
  'Pick a problem, run code, and grow step by step.',
] as const;

export const ASTRAL_ASSET_MANIFEST = {
  byteWave: '/images/astral/byte-wave.png',
  envTwilightCitadel: '/images/astral/env-twilight-citadel.jpg',
  envBridgeForeground: '/images/astral/env-bridge-foreground.png',
  envSanctumInterior: '/images/astral/env-sanctum-interior.jpg',
} as const;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getScrollProgress(): number {
  if (typeof window === 'undefined') {
    return 0;
  }
  return Math.min(1, Math.max(0, window.scrollY / 680));
}

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function AstralFireflies({
  count = 18,
  seed = 42,
}: {
  count?: number;
  seed?: number;
}): ReactElement {
  const flies = useMemo(() => {
    const rand = seeded(seed);
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      left: 8 + rand() * 84,
      top: 14 + rand() * 74,
      size: 3 + rand() * 4.5,
      dx: `${(rand() - 0.5) * 70}px`,
      dy: `${(rand() - 0.5) * 70}px`,
      delay: rand() * -8,
      duration: 5.5 + rand() * 5.5,
    }));
  }, [count, seed]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {flies.map((f) => (
        <span
          key={f.id}
          className="astral-firefly"
          style={
            {
              left: `${f.left}%`,
              top: `${f.top}%`,
              width: f.size,
              height: f.size,
              animationDelay: `${f.delay}s`,
              animationDuration: `${f.duration}s`,
              '--dx': f.dx,
              '--dy': f.dy,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export interface AstralHeroStageProps {
  comment?: string;
  parallaxOffset?: number;
  pointerOffset?: { x: number; y: number };
  animateMotion?: boolean;
}

export function AstralHeroFallback({
  comment = ASTRAL_MENTOR_COMMENTS[0],
  parallaxOffset = 0,
  pointerOffset = { x: 0, y: 0 },
  animateMotion = false,
}: AstralHeroStageProps): ReactElement {
  const skyX = animateMotion ? -pointerOffset.x * 10 : 0;
  const skyY = animateMotion ? parallaxOffset * 32 - pointerOffset.y * 6 : 0;

  const byteX = animateMotion ? parallaxOffset * 14 - pointerOffset.x * 20 : 0;
  const byteY = animateMotion
    ? parallaxOffset * -12 - pointerOffset.y * 10
    : 0;

  const foreX = animateMotion ? -pointerOffset.x * 34 : 0;
  const foreY = animateMotion
    ? parallaxOffset * -28 - pointerOffset.y * 16
    : 0;

  return (
    <div
      role="img"
      aria-label="FUN CODE Astral Coding Universe: Twilight Citadel floating above misty mountains with Byte waving on the stone bridge"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* Plane 1: Deep twilight sky, distant mountains, and floating Astral Citadel */}
      <div
        style={{
          transform: `translate3d(${skyX}px, ${skyY}px, 0)`,
        }}
        className="absolute -inset-[4%] transition-transform duration-200 ease-out motion-reduce:transform-none"
      >
        <img
          src={ASTRAL_ASSET_MANIFEST.envTwilightCitadel}
          alt=""
          className="astral-hero-settle h-full w-full object-cover object-[72%_center] sm:object-[68%_center]"
        />
      </div>

      {/* Editorial twilight scrim for guaranteed WCAG AA text contrast on the left */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#0E0A1F]/95 via-[#0E0A1F]/70 to-[#0E0A1F]/15 lg:via-[#0E0A1F]/58 lg:to-transparent"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#0E0A1F] via-transparent to-[#0E0A1F]/45"
      />

      {/* Atmospheric lavender/rose horizon mist */}
      <div
        aria-hidden="true"
        className="astral-glow-pulse absolute -bottom-16 right-[22%] h-72 w-96 rounded-full bg-fuchsia-500/18 blur-3xl"
      />

      {/* Plane 2: Ambient fireflies & lantern light motes */}
      {animateMotion ? <AstralFireflies count={16} seed={19} /> : null}

      {/* Plane 3: Foreground stone bridge balustrade & glowing amber lanterns */}
      <div
        style={{
          transform: `translate3d(${foreX}px, ${foreY}px, 0)`,
        }}
        className="pointer-events-none absolute -inset-x-[4%] -bottom-[3%] z-10 hidden h-[56%] transition-transform duration-200 ease-out motion-reduce:transform-none lg:block"
      >
        <img
          src={ASTRAL_ASSET_MANIFEST.envBridgeForeground}
          alt=""
          className="h-full w-full object-cover object-right-bottom opacity-85"
        />
      </div>

      {/* Bottom seamless transition gradient into Story Section */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-[15] h-28 bg-gradient-to-b from-transparent to-[#0E0A1F]"
      />

      {/* Plane 4: Zazu in the foreground standing clearly on his pedestal in front of the bridge & lamp */}
      <div
        style={{
          transform: `translate3d(${byteX}px, ${byteY}px, 0)`,
        }}
        className="pointer-events-auto absolute bottom-5 right-[4%] z-20 hidden items-end transition-transform duration-200 ease-out motion-reduce:transform-none md:flex lg:bottom-8 lg:right-[7%]"
      >
        {/* Soft twilight rim backlight behind Zazu for crisp separation from the bridge */}
        <div
          aria-hidden="true"
          className="astral-glow-pulse pointer-events-none absolute bottom-6 left-1/2 h-52 w-52 -translate-x-1/2 rounded-full bg-violet-400/20 blur-3xl"
        />

        <ZazuCompanion
          mood="welcome"
          message={comment}
          surface="dark"
          size="lg"
          imageSrc={ASTRAL_ASSET_MANIFEST.byteWave}
          alt="Zazu standing on the stone bridge and waving in a cobalt-blue hoodie"
        />
      </div>
    </div>
  );
}

export function AstralWelcomeHero(): ReactElement {
  const particleCanvasRef = useRef<HTMLDivElement>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    prefersReducedMotion(),
  );
  const [scrollProgress, setScrollProgress] = useState(0);
  const [pointerOffset, setPointerOffset] = useState({ x: 0, y: 0 });
  const [commentIndex, setCommentIndex] = useState(0);

  const activeComment = useMemo(() => {
    if (scrollProgress > 0.55) {
      return ASTRAL_MENTOR_COMMENTS[2];
    }
    if (scrollProgress > 0.12) {
      return ASTRAL_MENTOR_COMMENTS[1];
    }
    return ASTRAL_MENTOR_COMMENTS[commentIndex] ?? ASTRAL_MENTOR_COMMENTS[0];
  }, [scrollProgress, commentIndex]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (): void => {
      setReducedMotion(media.matches);
    };

    media.addEventListener('change', handleChange);
    return () => {
      media.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      return undefined;
    }

    let rafPointer = 0;
    const handleScroll = (): void => {
      setScrollProgress(getScrollProgress());
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') {
        return;
      }
      const nextX = event.clientX / window.innerWidth - 0.5;
      const nextY = event.clientY / window.innerHeight - 0.5;
      window.cancelAnimationFrame(rafPointer);
      rafPointer = window.requestAnimationFrame(() => {
        setPointerOffset({ x: nextX, y: nextY });
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    const timer = window.setInterval(() => {
      setCommentIndex((prev) => (prev + 1) % ASTRAL_MENTOR_COMMENTS.length);
    }, 5200);

    return () => {
      window.cancelAnimationFrame(rafPointer);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('pointermove', handlePointerMove);
      window.clearInterval(timer);
    };
  }, [reducedMotion]);

  // Lightweight Three.js atmospheric starlight motes across the twilight sky
  useEffect(() => {
    if (reducedMotion) {
      return undefined;
    }

    const container = particleCanvasRef.current;
    if (!container) {
      return undefined;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      return undefined;
    }

    const scene = new THREE.Scene();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 40);
    camera.position.z = 6;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const count = 64;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 13;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 7;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 3.5;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const material = new THREE.PointsMaterial({
      color: 0xf5d0fe,
      size: 0.055,
      transparent: true,
      opacity: 0.7,
    });

    const points = new THREE.Points(geometry, material);
    scene.add(points);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const nextW = Math.max(container.clientWidth, 320);
            const nextH = Math.max(container.clientHeight, 320);
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
            renderer.setSize(nextW, nextH);
          })
        : null;
    resizeObserver?.observe(container);

    let rafId = 0;
    const start = performance.now();
    const animate = (now: number): void => {
      rafId = window.requestAnimationFrame(animate);
      const elapsed = (now - start) / 1000;
      points.rotation.y = elapsed * 0.025;
      points.position.y = Math.sin(elapsed * 0.45) * 0.12;
      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [reducedMotion]);

  return (
    <>
      <AstralHeroFallback
        comment={activeComment}
        parallaxOffset={scrollProgress}
        pointerOffset={pointerOffset}
        animateMotion={!reducedMotion}
      />
      {!reducedMotion ? (
        <div
          ref={particleCanvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[5]"
        />
      ) : null}
    </>
  );
}

export default AstralWelcomeHero;
