import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

const COIN_COUNT = 18;
const ANIMATION_MS = 1050;

export default function CelebrationOverlay({ type, onComplete }) {
  const [unavailable, setUnavailable] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let active = true;
    let disposed = false;
    let renderer;
    let scene;
    let frameId;
    let resize;
    let coins = [];
    let materials = [];
    let geometries = [];
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      if (resize) window.removeEventListener('resize', resize);
      geometries.forEach((geometry) => {
        try { geometry.dispose(); } catch (error) {
          if (import.meta.env.DEV) console.warn('Could not dispose celebration geometry.', error);
        }
      });
      materials.forEach((material) => {
        try { material.dispose(); } catch (error) {
          if (import.meta.env.DEV) console.warn('Could not dispose celebration material.', error);
        }
      });
      scene?.clear();
      if (renderer) {
        try { renderer.dispose(); } catch (error) {
          if (import.meta.env.DEV) console.warn('Could not dispose celebration renderer.', error);
        }
        renderer.domElement.remove();
      }
    };
    const useFallback = (error) => {
      if (!active) return;
      console.warn('Three.js celebration is unavailable; using the lightweight fallback.', error);
      cleanup();
      setUnavailable(true);
    };

    try {
      scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 100);
      camera.position.z = 9;
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.className = 'three-fx-canvas';
      renderer.domElement.setAttribute('aria-hidden', 'true');
      document.body.appendChild(renderer.domElement);

      scene.add(new THREE.AmbientLight(0xffffff, 1.7));
      const keyLight = new THREE.PointLight(type === 'income' ? 0x6ee7b7 : 0xfb7185, 65, 24);
      keyLight.position.set(-2, 3, 5);
      scene.add(keyLight);

      const geometry = new THREE.CylinderGeometry(0.17, 0.17, 0.045, 24, 1);
      const faceGeometry = new THREE.CircleGeometry(0.12, 24);
      geometries.push(geometry, faceGeometry);
      for (let index = 0; index < COIN_COUNT; index += 1) {
        const material = new THREE.MeshStandardMaterial({
          color: type === 'income' ? 0xfbbf24 : 0xfb7185,
          metalness: 0.78,
          roughness: 0.23,
          transparent: true,
          opacity: 1,
        });
        materials.push(material);
        const coin = new THREE.Group();
        const edge = new THREE.Mesh(geometry, material);
        edge.rotation.x = Math.PI / 2;
        coin.add(edge);
        const faceMaterial = new THREE.MeshStandardMaterial({
          color: type === 'income' ? 0xfde68a : 0xfecdd3,
          metalness: 0.55,
          roughness: 0.3,
          transparent: true,
          opacity: 1,
        });
        materials.push(faceMaterial);
        const face = new THREE.Mesh(faceGeometry, faceMaterial);
        face.position.z = 0.024;
        coin.add(face);
        coin.userData = {
          x: (Math.random() - 0.5) * 1.1,
          z: (Math.random() - 0.5) * 1.5,
          spread: 0.8 + Math.random() * 2.4,
          lift: 1.8 + Math.random() * 2.8,
          spin: (Math.random() - 0.5) * 9,
          drift: (Math.random() - 0.5) * 2.4,
        };
        scene.add(coin);
        coins.push(coin);
      }

      const startedAt = performance.now();
      const renderFrame = (now) => {
        if (!active) return;
        try {
          const progress = Math.min((now - startedAt) / ANIMATION_MS, 1);
          const eased = 1 - ((1 - progress) ** 2);
          coins.forEach((coin, index) => {
            const { x, z, spread, lift, spin, drift } = coin.userData;
            const direction = index % 2 === 0 ? 1 : -1;
            coin.position.x = x + drift * eased + direction * spread * eased * 0.42;
            coin.position.y = type === 'income'
              ? lift * eased - 1.8 * eased * eased
              : -lift * eased - 0.8 * eased * eased;
            coin.position.z = z;
            coin.rotation.set(0.35 + eased * spin, eased * (spin * 0.7), eased * spin * 0.3);
            coin.children.forEach((part) => { part.material.opacity = 1 - progress; });
          });
          renderer.render(scene, camera);
          if (progress < 1) frameId = window.requestAnimationFrame(renderFrame);
          else onCompleteRef.current?.();
        } catch (error) {
          useFallback(error);
        }
      };

      resize = () => {
        try {
          camera.aspect = window.innerWidth / window.innerHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(window.innerWidth, window.innerHeight);
        } catch (error) {
          useFallback(error);
        }
      };
      window.addEventListener('resize', resize);
      frameId = window.requestAnimationFrame(renderFrame);
    } catch (error) {
      useFallback(error);
    }

    return () => {
      active = false;
      cleanup();
    };
  }, [type]);

  useEffect(() => {
    if (!unavailable) return undefined;
    const timer = window.setTimeout(() => onCompleteRef.current?.(), ANIMATION_MS + 100);
    return () => window.clearTimeout(timer);
  }, [unavailable]);

  if (!unavailable) return null;
  return (
    <div className={`three-fx-fallback ${type}`} style={{ '--module': type === 'income' ? '#10b981' : '#ff5a36' }} aria-hidden="true">
      {Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--i': index }} />)}
    </div>
  );
}
