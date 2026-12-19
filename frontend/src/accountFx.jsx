import { useEffect, useState } from 'react';

export function useAccountMotionTier({ animationsEnabled, batterySaver }) {
  const [mediaReduced, setMediaReduced] = useState(() => (
    typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));
  const [deviceLite, setDeviceLite] = useState(() => (
    typeof navigator !== 'undefined' && navigator.connection?.saveData === true
  ));
  const [lowBattery, setLowBattery] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const connection = navigator.connection;
    let active = true;
    let battery;

    const updateMedia = () => setMediaReduced(Boolean(mediaQuery?.matches));
    const updateConnection = () => setDeviceLite(connection?.saveData === true);
    const updateBattery = () => setLowBattery(Boolean(battery && battery.level <= 0.2 && !battery.charging));

    mediaQuery?.addEventListener?.('change', updateMedia);
    if (mediaQuery && !mediaQuery.addEventListener) mediaQuery.addListener?.(updateMedia);
    connection?.addEventListener?.('change', updateConnection);
    updateMedia();
    updateConnection();

    if (typeof navigator.getBattery === 'function') {
      try {
        navigator.getBattery().then((result) => {
          if (!active) return;
          battery = result;
          updateBattery();
          battery.addEventListener?.('levelchange', updateBattery);
          battery.addEventListener?.('chargingchange', updateBattery);
        }).catch(() => {});
      } catch {
        setLowBattery(false);
      }
    }

    return () => {
      active = false;
      mediaQuery?.removeEventListener?.('change', updateMedia);
      if (mediaQuery && !mediaQuery.removeEventListener) mediaQuery.removeListener?.(updateMedia);
      connection?.removeEventListener?.('change', updateConnection);
      battery?.removeEventListener?.('levelchange', updateBattery);
      battery?.removeEventListener?.('chargingchange', updateBattery);
    };
  }, []);

  if (mediaReduced || !animationsEnabled) return 'off';
  if (batterySaver || deviceLite || lowBattery) return 'lite';
  return 'full';
}

export function TiltSurface({ as: Element = 'div', className = '', children, ...props }) {
  return <Element className={`fx-surface ${className}`.trim()} {...props}>{children}</Element>;
}
