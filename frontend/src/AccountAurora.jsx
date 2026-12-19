import { useEffect, useRef } from 'react';

const PARTICLE_COUNT = 48;
const FRAME_INTERVAL = 1000 / 30;

export default function AccountAurora({ accent = '#10b981' }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    let context;
    try {
      context = canvas?.getContext('2d', { alpha: true });
    } catch (error) {
      if (import.meta.env.DEV) console.warn('Account aurora canvas is unavailable.', error);
      return undefined;
    }
    if (!canvas || !context) return undefined;

    const particles = Array.from({ length: PARTICLE_COUNT }, () => ({
      x: Math.random(),
      y: Math.random(),
      radius: 0.7 + Math.random() * 1.7,
      speed: 0.0007 + Math.random() * 0.0014,
      phase: Math.random() * Math.PI * 2,
    }));
    let width = 0;
    let height = 0;
    let frame = 0;
    let lastFrame = 0;
    let isVisible = document.visibilityState === 'visible';
    const resize = () => {
      try {
        const bounds = canvas.getBoundingClientRect();
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
        width = Math.max(1, bounds.width);
        height = Math.max(1, bounds.height);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
      } catch (error) {
        if (import.meta.env.DEV) console.warn('Could not resize the account aurora canvas.', error);
        isVisible = false;
      }
    };
    const draw = (now) => {
      frame = 0;
      if (!isVisible || document.hidden) return;
      if (now - lastFrame < FRAME_INTERVAL) {
        frame = window.requestAnimationFrame(draw);
        return;
      }
      lastFrame = now;
      try {
        context.clearRect(0, 0, width, height);
        const glow = context.createRadialGradient(width * 0.72, height * 0.18, 0, width * 0.72, height * 0.18, width * 0.65);
        glow.addColorStop(0, `${accent}22`);
        glow.addColorStop(1, `${accent}00`);
        context.fillStyle = glow;
        context.fillRect(0, 0, width, height);
        particles.forEach((particle) => {
          particle.y -= particle.speed;
          if (particle.y < -0.03) particle.y = 1.03;
          const pulse = 0.35 + (Math.sin(now * 0.001 + particle.phase) + 1) * 0.22;
          context.beginPath();
          context.arc(particle.x * width, particle.y * height, particle.radius, 0, Math.PI * 2);
          context.fillStyle = `${accent}${Math.round(pulse * 255).toString(16).padStart(2, '0')}`;
          context.fill();
        });
        frame = window.requestAnimationFrame(draw);
      } catch (error) {
        if (import.meta.env.DEV) console.warn('Account aurora animation stopped safely.', error);
        frame = 0;
        isVisible = false;
        try { context.clearRect(0, 0, width, height); } catch { /* Canvas may already be detached. */ }
      }
    };
    const start = () => {
      if (!frame && isVisible && !document.hidden) frame = window.requestAnimationFrame(draw);
    };
    const stop = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      try {
        context.clearRect(0, 0, width, height);
      } catch (error) {
        if (import.meta.env.DEV) console.warn('Could not clear the account aurora canvas.', error);
      }
    };
    const onVisibilityChange = () => {
      isVisible = document.visibilityState === 'visible';
      if (isVisible) start();
      else stop();
    };
    try {
      resize();
    } catch (error) {
      if (import.meta.env.DEV) console.warn('Could not initialize the account aurora canvas.', error);
      return undefined;
    }
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    start();

    return () => {
      stop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch (error) {
        if (import.meta.env.DEV) console.warn('Could not release the account aurora canvas.', error);
      }
    };
  }, [accent]);

  return <canvas ref={canvasRef} className="account-aurora" aria-hidden="true" />;
}
