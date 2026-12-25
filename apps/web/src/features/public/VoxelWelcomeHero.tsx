import { Badge } from '@fun-code/ui';
import { MessageCircle, Sparkles } from 'lucide-react';
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

const MENTOR_COMMENTS = [
  "Hi! I'm Byte. Ready to explore FUN CODE?",
  'Scroll down to walk the path with me!',
  'Pick a problem, run code, and grow step by step.',
] as const;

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
  const maxScroll = 520;
  return Math.min(1, Math.max(0, window.scrollY / maxScroll));
}

function createVoxelBox(
  w: number,
  h: number,
  d: number,
  color: number,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, d);
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.78,
    metalness: 0.04,
  });
  geometries.push(geometry);
  materials.push(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

interface ByteRig {
  root: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
}

function buildByteCharacter(
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): ByteRig {
  const root = new THREE.Group();

  const hoodieBlue = 0x2563eb;
  const hoodieDark = 0x1d4ed8;
  const pantsNavy = 0x1e293b;
  const skinWarm = 0xf6c7a1;
  const hairBlack = 0x111827;
  const shoeWhite = 0xf8fafc;

  // Legs (pivoted at hip y = 0.75)
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.18, 0.75, 0);
  const leftLeg = createVoxelBox(0.28, 0.56, 0.28, pantsNavy, geometries, materials);
  leftLeg.position.set(0, -0.28, 0);
  const leftShoe = createVoxelBox(0.3, 0.18, 0.36, shoeWhite, geometries, materials);
  leftShoe.position.set(0, -0.64, 0.04);
  leftLegPivot.add(leftLeg, leftShoe);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.18, 0.75, 0);
  const rightLeg = createVoxelBox(0.28, 0.56, 0.28, pantsNavy, geometries, materials);
  rightLeg.position.set(0, -0.28, 0);
  const rightShoe = createVoxelBox(0.3, 0.18, 0.36, shoeWhite, geometries, materials);
  rightShoe.position.set(0, -0.64, 0.04);
  rightLegPivot.add(rightLeg, rightShoe);

  // Torso (blue hoodie)
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 1.15, 0);

  const chest = createVoxelBox(0.76, 0.82, 0.44, hoodieBlue, geometries, materials);
  const pocket = createVoxelBox(0.46, 0.24, 0.06, hoodieDark, geometries, materials);
  pocket.position.set(0, -0.18, 0.23);
  const hoodBack = createVoxelBox(0.68, 0.22, 0.2, hoodieDark, geometries, materials);
  hoodBack.position.set(0, 0.32, -0.22);
  torsoGroup.add(chest, pocket, hoodBack);

  // Arms (pivoted at shoulders)
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.5, 1.44, 0);
  const leftSleeve = createVoxelBox(0.24, 0.54, 0.24, hoodieBlue, geometries, materials);
  leftSleeve.position.set(0, -0.22, 0);
  const leftHand = createVoxelBox(0.2, 0.18, 0.2, skinWarm, geometries, materials);
  leftHand.position.set(0, -0.56, 0);
  leftArmPivot.add(leftSleeve, leftHand);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.5, 1.44, 0);
  const rightSleeve = createVoxelBox(0.24, 0.54, 0.24, hoodieBlue, geometries, materials);
  rightSleeve.position.set(0, -0.22, 0);
  const rightHand = createVoxelBox(0.2, 0.18, 0.2, skinWarm, geometries, materials);
  rightHand.position.set(0, -0.56, 0);
  rightArmPivot.add(rightSleeve, rightHand);

  // Head + friendly face + fluffy black hair (no glasses)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.92, 0);

  const head = createVoxelBox(0.72, 0.72, 0.68, skinWarm, geometries, materials);
  headGroup.add(head);

  // Friendly eyes & subtle smile
  const leftEye = createVoxelBox(0.09, 0.12, 0.05, hairBlack, geometries, materials);
  leftEye.position.set(-0.15, 0.02, 0.34);
  const rightEye = createVoxelBox(0.09, 0.12, 0.05, hairBlack, geometries, materials);
  rightEye.position.set(0.15, 0.02, 0.34);
  const smile = createVoxelBox(0.2, 0.05, 0.04, 0xb45309, geometries, materials);
  smile.position.set(0, -0.16, 0.34);
  headGroup.add(leftEye, rightEye, smile);

  // Fluffy black hair layers
  const hairTop = createVoxelBox(0.82, 0.26, 0.78, hairBlack, geometries, materials);
  hairTop.position.set(0, 0.38, -0.02);
  const hairTuftA = createVoxelBox(0.44, 0.16, 0.42, hairBlack, geometries, materials);
  hairTuftA.position.set(-0.1, 0.52, 0.08);
  const hairTuftB = createVoxelBox(0.32, 0.14, 0.36, hairBlack, geometries, materials);
  hairTuftB.position.set(0.18, 0.5, -0.06);
  const hairBack = createVoxelBox(0.78, 0.52, 0.2, hairBlack, geometries, materials);
  hairBack.position.set(0, 0.12, -0.32);
  const hairBangs = createVoxelBox(0.68, 0.14, 0.14, hairBlack, geometries, materials);
  hairBangs.position.set(0, 0.26, 0.34);
  headGroup.add(hairTop, hairTuftA, hairTuftB, hairBack, hairBangs);

  root.add(
    leftLegPivot,
    rightLegPivot,
    torsoGroup,
    leftArmPivot,
    rightArmPivot,
    headGroup,
  );

  return {
    root,
    torsoGroup,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
  };
}

function buildVoxelTree(
  x: number,
  y: number,
  z: number,
  scale: number,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): THREE.Group {
  const tree = new THREE.Group();
  tree.position.set(x, y, z);
  tree.scale.setScalar(scale);

  const trunk = createVoxelBox(0.42, 1.0, 0.42, 0x854d0e, geometries, materials);
  trunk.position.set(0, 0.5, 0);

  const canopyLow = createVoxelBox(1.35, 0.72, 1.35, 0x16a34a, geometries, materials);
  canopyLow.position.set(0, 1.25, 0);

  const canopyTop = createVoxelBox(0.9, 0.58, 0.9, 0x22c55e, geometries, materials);
  canopyTop.position.set(0, 1.82, 0);

  tree.add(trunk, canopyLow, canopyTop);
  return tree;
}

function buildLandscape(
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): { world: THREE.Group; clouds: THREE.Group } {
  const world = new THREE.Group();

  // Base meadow island & earth under-layer
  const earthBase = createVoxelBox(14, 1.4, 16, 0x92400e, geometries, materials);
  earthBase.position.set(0, -0.95, 0);
  const meadowTop = createVoxelBox(14.4, 0.5, 16.4, 0x4ade80, geometries, materials);
  meadowTop.position.set(0, -0.25, 0);
  world.add(earthBase, meadowTop);

  // Simple stepped green hills on left & right
  const leftHillA = createVoxelBox(4.8, 1.1, 6.2, 0x22c55e, geometries, materials);
  leftHillA.position.set(-4.4, 0.5, -1.5);
  const leftHillB = createVoxelBox(3.1, 0.9, 3.8, 0x16a34a, geometries, materials);
  leftHillB.position.set(-4.8, 1.4, -2.2);

  const rightHillA = createVoxelBox(5.2, 1.3, 7.0, 0x22c55e, geometries, materials);
  rightHillA.position.set(4.5, 0.6, -2.5);
  const rightHillB = createVoxelBox(3.2, 1.1, 4.2, 0x16a34a, geometries, materials);
  rightHillB.position.set(4.9, 1.65, -3.4);
  world.add(leftHillA, leftHillB, rightHillA, rightHillB);

  // Minimal stepped pathway
  for (let i = 0; i < 11; i += 1) {
    const zPos = 4.2 - i * 0.95;
    const xPos = Math.sin(i * 0.45) * 0.45;
    const stone = createVoxelBox(1.8, 0.14, 0.88, 0xfde68a, geometries, materials);
    stone.position.set(xPos, 0.05, zPos);
    world.add(stone);
  }

  // A few minimal voxel trees
  world.add(
    buildVoxelTree(-3.8, 1.05, -0.2, 0.95, geometries, materials),
    buildVoxelTree(-5.2, 1.85, -2.8, 0.8, geometries, materials),
    buildVoxelTree(3.6, 1.25, -0.6, 1.0, geometries, materials),
    buildVoxelTree(5.2, 2.2, -3.6, 0.85, geometries, materials),
  );

  // Soft white voxel clouds
  const clouds = new THREE.Group();
  const cloudPositions: Array<[number, number, number, number]> = [
    [-4.2, 4.8, -5.0, 1.0],
    [3.8, 5.2, -6.2, 1.15],
    [0.2, 5.6, -7.5, 0.9],
  ];
  for (const [cx, cy, cz, scale] of cloudPositions) {
    const cloud = new THREE.Group();
    cloud.position.set(cx, cy, cz);
    cloud.scale.setScalar(scale);
    const mainBlock = createVoxelBox(2.0, 0.55, 0.9, 0xffffff, geometries, materials);
    const topBlock = createVoxelBox(1.1, 0.45, 0.75, 0xffffff, geometries, materials);
    topBlock.position.set(0.1, 0.4, 0);
    cloud.add(mainBlock, topBlock);
    clouds.add(cloud);
  }
  world.add(clouds);

  return { world, clouds };
}

export function VoxelStaticFallback({
  comment,
}: {
  comment: string;
}): ReactElement {
  return (
    <div className="rounded-3xl border border-white/90 bg-fc-card/95 p-3 shadow-fc-elevated">
      <div className="relative overflow-hidden rounded-2xl border border-fc-border bg-gradient-to-b from-[#CDE8FF] via-[#E5F3FF] to-[#DCFCE7]">
        <img
          src="/images/coding-universe-hero.jpg"
          alt="FUN CODE — The Coding Universe voxel landscape"
          className="block aspect-[4/3] w-full object-cover"
        />
        <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-2xl border border-white/80 bg-fc-card/95 px-3.5 py-2.5 shadow-sm backdrop-blur-sm">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-fc-primary text-white">
            <MessageCircle aria-hidden="true" className="h-4 w-4" />
          </span>
          <p className="text-xs font-semibold text-fc-ink">{comment}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 px-1.5 pb-0.5">
        <div className="min-w-0">
          <p className="font-display text-sm font-bold text-fc-ink">
            Byte&apos;s Coding Path
          </p>
          <p className="text-xs text-fc-ink-muted">
            Interactive Workspace · Live Judge · Guided Mentorship
          </p>
        </div>
        <Badge variant="indigo">
          <Sparkles aria-hidden="true" className="h-3 w-3" />
          FUN CODE
        </Badge>
      </div>
    </div>
  );
}

export function VoxelWelcomeHero(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fallbackMode, setFallbackMode] = useState(() => prefersReducedMotion());
  const [scrollProgress, setScrollProgress] = useState(0);
  const [commentIndex, setCommentIndex] = useState(0);

  const activeComment = useMemo(() => {
    if (scrollProgress > 0.55) {
      return MENTOR_COMMENTS[2];
    }
    if (scrollProgress > 0.12) {
      return MENTOR_COMMENTS[1];
    }
    return MENTOR_COMMENTS[commentIndex] ?? MENTOR_COMMENTS[0];
  }, [scrollProgress, commentIndex]);

  useEffect(() => {
    if (fallbackMode) {
      return undefined;
    }

    const timer = window.setInterval(() => {
      setCommentIndex((prev) => (prev + 1) % MENTOR_COMMENTS.length);
    }, 5200);

    return () => {
      window.clearInterval(timer);
    };
  }, [fallbackMode]);

  useEffect(() => {
    if (fallbackMode) {
      return undefined;
    }

    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      setFallbackMode(true);
      return undefined;
    }

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const scene = new THREE.Scene();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 260);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    camera.position.set(0.4, 3.2, 7.2);
    camera.lookAt(0, 1.3, 0);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const hemiLight = new THREE.HemisphereLight(0xeef7ff, 0x3f6212, 1.15);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    sunLight.position.set(5, 9, 6);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    scene.add(sunLight);

    const { world, clouds } = buildLandscape(geometries, materials);
    scene.add(world);

    const byte = buildByteCharacter(geometries, materials);
    byte.root.position.set(0, 0.12, 2.5);
    byte.root.rotation.y = Math.PI; // Facing visitor initially to wave
    scene.add(byte.root);

    let targetProgress = getScrollProgress();
    let smoothedProgress = targetProgress;
    let walkPhase = 0;
    let rafId = 0;
    const startTime = performance.now();

    const handleScroll = (): void => {
      const next = getScrollProgress();
      targetProgress = next;
      setScrollProgress(next);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const nextW = Math.max(container.clientWidth, 320);
            const nextH = Math.max(container.clientHeight, 260);
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
            renderer.setSize(nextW, nextH);
          })
        : null;
    resizeObserver?.observe(container);

    const animate = (now: number): void => {
      rafId = window.requestAnimationFrame(animate);
      const elapsed = (now - startTime) / 1000;

      const deltaProgress = targetProgress - smoothedProgress;
      smoothedProgress += deltaProgress * 0.08;
      const walkSpeed = Math.min(1, Math.abs(deltaProgress) * 28);

      // Move Byte naturally forward along the pathway as visitor scrolls
      const pathZ = 2.5 - smoothedProgress * 4.4;
      const pathX = Math.sin(smoothedProgress * Math.PI * 1.4) * 0.42;
      byte.root.position.x = pathX;
      byte.root.position.z = pathZ;

      // Turn Byte smoothly from facing visitor (wave) toward walking along the path
      const targetYaw = smoothedProgress > 0.06 ? Math.PI * 0.12 : Math.PI;
      byte.root.rotation.y += (targetYaw - byte.root.rotation.y) * 0.08;

      const isWaving = elapsed < 2.8 && smoothedProgress < 0.05;
      if (isWaving) {
        byte.rightArmPivot.rotation.z = -2.4 + Math.sin(elapsed * 7) * 0.35;
        byte.rightArmPivot.rotation.x = 0;
        byte.leftArmPivot.rotation.x = Math.sin(elapsed * 2) * 0.05;
        byte.leftLegPivot.rotation.x = 0;
        byte.rightLegPivot.rotation.x = 0;
        byte.headGroup.rotation.z = Math.sin(elapsed * 3) * 0.06;
      } else if (walkSpeed > 0.04) {
        walkPhase += 0.14 + walkSpeed * 0.18;
        const swing = Math.sin(walkPhase) * 0.55 * Math.max(0.35, walkSpeed);
        byte.leftLegPivot.rotation.x = swing;
        byte.rightLegPivot.rotation.x = -swing;
        byte.leftArmPivot.rotation.x = -swing * 0.8;
        byte.rightArmPivot.rotation.x = swing * 0.8;
        byte.rightArmPivot.rotation.z = 0;
        byte.root.position.y = 0.12 + Math.abs(Math.sin(walkPhase)) * 0.06;
        byte.headGroup.rotation.z = 0;
      } else {
        // Subtle idle breathing & calm posture
        byte.leftLegPivot.rotation.x *= 0.85;
        byte.rightLegPivot.rotation.x *= 0.85;
        byte.leftArmPivot.rotation.x *= 0.85;
        byte.rightArmPivot.rotation.x *= 0.85;
        byte.rightArmPivot.rotation.z *= 0.85;
        byte.root.position.y = 0.12 + Math.sin(elapsed * 2.1) * 0.02;
        byte.headGroup.rotation.y = Math.sin(elapsed * 1.1) * 0.08;
        byte.headGroup.rotation.z = 0;
      }

      // Gentle cloud drift
      clouds.position.x = Math.sin(elapsed * 0.25) * 0.35;

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', handleScroll);
      resizeObserver?.disconnect();

      for (const geometry of geometries) {
        geometry.dispose();
      }
      for (const material of materials) {
        material.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [fallbackMode]);

  if (fallbackMode) {
    return <VoxelStaticFallback comment={activeComment} />;
  }

  return (
    <div className="rounded-3xl border border-white/90 bg-fc-card/95 p-3 shadow-fc-elevated">
      <div className="relative overflow-hidden rounded-2xl border border-fc-border bg-gradient-to-b from-[#BFE2FF] via-[#DCEEFF] to-[#DCFCE7]">
        <div
          ref={containerRef}
          role="img"
          aria-label="Interactive 3D voxel world featuring Byte in a blue hoodie walking along a green hill pathway"
          className="aspect-[4/3] w-full"
        />

        {/* Friendly Mentor Speech Bubble */}
        <div
          aria-live="polite"
          className="pointer-events-none absolute left-3 top-3 max-w-[85%] rounded-2xl border border-white/90 bg-fc-card/95 px-3.5 py-2 shadow-sm backdrop-blur-sm"
        >
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-fc-primary text-white">
              <MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />
            </span>
            <p className="text-xs font-semibold text-fc-ink">{activeComment}</p>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 px-1.5 pb-0.5">
        <div className="min-w-0">
          <p className="font-display text-sm font-bold text-fc-ink">
            Byte — Your Coding Guide
          </p>
          <p className="text-xs text-fc-ink-muted">
            Scroll gently to walk the voxel path
          </p>
        </div>
        <Badge variant="success">Live 3D</Badge>
      </div>
    </div>
  );
}

export default VoxelWelcomeHero;
