import { useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { encodeGeohash } from '@saathi/shared';

export interface InteractivePinMapProps {
  lat: number;
  lng: number;
  geohash: string;
  onPinMoved: (nextLat: number, nextLng: number) => void;
}

/**
 * Elder-friendly interactive draggable map pin component (zero Google Maps APIs).
 * Supports pointer dragging on the map surface AND large >= 48x48px N/S/E/W buttons
 * for keyboard/accessible fine-tuning.
 */
export function InteractivePinMap({
  lat,
  lng,
  geohash,
  onPinMoved,
}: InteractivePinMapProps) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pinOffset, setPinOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ clientX: number; clientY: number } | null>(null);

  const clampLat = (val: number) => Math.max(-85, Math.min(85, Number(val.toFixed(5))));
  const clampLng = (val: number) => Math.max(-180, Math.min(180, Number(val.toFixed(5))));

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    dragStartRef.current = { clientX: e.clientX, clientY: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dx = Math.max(-80, Math.min(80, e.clientX - dragStartRef.current.clientX));
    const dy = Math.max(-60, Math.min(60, e.clientY - dragStartRef.current.clientY));
    setPinOffset({ x: dx, y: dy });
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    // ~0.00005 deg (~5.5m) per pixel dragged
    const dLat = -pinOffset.y * 0.00005;
    const dLng = pinOffset.x * 0.00005;
    setPinOffset({ x: 0, y: 0 });
    dragStartRef.current = null;
    if (Math.abs(dLat) > 0.00005 || Math.abs(dLng) > 0.00005) {
      onPinMoved(clampLat(lat + dLat), clampLng(lng + dLng));
    }
  };

  const nudge = (dLat: number, dLng: number) => {
    onPinMoved(clampLat(lat + dLat), clampLng(lng + dLng));
  };

  const computedHash = geohash || encodeGeohash(lat, lng, 7);

  return (
    <div
      style={{
        marginTop: '0.75rem',
        padding: '0.85rem',
        borderRadius: '16px',
        border: '2px solid var(--color-primary)',
        backgroundColor: 'var(--color-bg)',
      }}
    >
      <p style={{ margin: '0 0 0.5rem', fontWeight: 700, color: 'var(--color-success)' }}>
        {t('booking.location.mapPinLabel')}: {lat.toFixed(4)}, {lng.toFixed(4)} ({computedHash})
      </p>

      {/* Draggable map canvas */}
      <div
        ref={boxRef}
        data-testid="interactive-pin-map"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          position: 'relative',
          height: '180px',
          borderRadius: '12px',
          border: '2px solid var(--color-border)',
          backgroundImage:
            'linear-gradient(to right, rgba(15,76,92,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,76,92,0.08) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
          backgroundColor: '#EAF4F6',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: dragging ? 'grabbing' : 'grab',
          userSelect: 'none',
          touchAction: 'none',
          overflow: 'hidden',
        }}
      >
        <div
          aria-label="Draggable pickup pin"
          style={{
            transform: `translate(${pinOffset.x}px, ${pinOffset.y}px)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <span
            style={{
              backgroundColor: 'var(--color-action)',
              color: '#FFFFFF',
              borderRadius: '9999px',
              padding: '0.45rem',
              boxShadow: '0 4px 12px rgba(20,39,46,0.28)',
              display: 'inline-flex',
            }}
          >
            <MapPin size={28} aria-hidden="true" />
          </span>
          <span
            style={{
              marginTop: '0.25rem',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text)',
              border: '1.5px solid var(--color-primary)',
              borderRadius: '8px',
              padding: '0.1rem 0.45rem',
              fontSize: '0.85rem',
              fontWeight: 700,
            }}
          >
            {lat.toFixed(4)}, {lng.toFixed(4)}
          </span>
        </div>
      </div>

      <p style={{ margin: '0.5rem 0', color: 'var(--color-text-muted)', fontSize: 'max(16px, 0.9rem)' }}>
        {t('booking.location.dragPinHint')}
      </p>

      {/* Accessible 48x48px directional buttons for fine-tuning without drag */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="tap-control"
          aria-label={t('booking.location.nudgeNorth')}
          onClick={() => nudge(0.0015, 0)}
        >
          <ArrowUp size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tap-control"
          aria-label={t('booking.location.nudgeSouth')}
          onClick={() => nudge(-0.0015, 0)}
        >
          <ArrowDown size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tap-control"
          aria-label={t('booking.location.nudgeWest')}
          onClick={() => nudge(0, -0.0015)}
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tap-control"
          aria-label={t('booking.location.nudgeEast')}
          onClick={() => nudge(0, 0.0015)}
        >
          <ArrowRight size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
