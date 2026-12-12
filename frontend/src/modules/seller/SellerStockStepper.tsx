import { useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../api';

interface SellerStockStepperProps {
  productId: string;
  variantId?: string;
  productName: string;
  currentStock: number;
  lowStockThreshold?: number;
  onStockUpdated: () => void;
  compact?: boolean;
}

export function SellerStockStepper({
  productId,
  variantId,
  productName,
  currentStock,
  lowStockThreshold = 5,
  onStockUpdated,
  compact = false,
}: SellerStockStepperProps): ReactNode {
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isOutOfStock = currentStock <= 0;
  const isLowStock = !isOutOfStock && currentStock <= lowStockThreshold;

  const handleAdjust = async (quantityChange: number, reason: string) => {
    if (loading || quantityChange === 0) return;
    setLoading(true);
    setError(null);
    setFeedback(null);
    try {
      await api.adjustSellerInventory(productId, {
        quantityChange,
        reason,
        ...(variantId ? { variantId } : {}),
      });
      const changeSign = quantityChange > 0 ? `+${quantityChange}` : `${quantityChange}`;
      setFeedback(`✓ ${changeSign} units updated successfully`);
      setTimeout(() => setFeedback(null), 3000);
      onStockUpdated();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not update stock';
      setError(msg);
      setTimeout(() => setError(null), 4500);
    } finally {
      setLoading(false);
    }
  };

  const toggleOutOfStock = async () => {
    if (isOutOfStock) {
      await handleAdjust(10, 'Restocked +10 units by seller');
    } else {
      await handleAdjust(-currentStock, 'Temporarily marked out of stock by seller');
    }
  };

  if (compact) {
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
        <button
          type="button"
          disabled={loading || currentStock <= 0}
          onClick={() => handleAdjust(-1, 'Deducted 1 unit (-1)')}
          title="Decrease 1 unit"
          style={{
            width: '28px',
            height: '28px',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            cursor: currentStock <= 0 ? 'not-allowed' : 'pointer',
            fontWeight: 800,
            fontSize: '1rem',
            lineHeight: 1,
            color: '#334155',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          −
        </button>
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 700,
            fontSize: '0.95rem',
            minWidth: '32px',
            textAlign: 'center',
            color: isOutOfStock ? '#dc2626' : isLowStock ? '#d97706' : '#15803d',
          }}
        >
          {currentStock}
        </span>
        <button
          type="button"
          disabled={loading}
          onClick={() => handleAdjust(1, 'Added 1 unit (+1)')}
          title="Increase 1 unit"
          style={{
            width: '28px',
            height: '28px',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            cursor: 'pointer',
            fontWeight: 800,
            fontSize: '1rem',
            lineHeight: 1,
            color: '#334155',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          +
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        padding: '0.85rem 1rem',
        borderRadius: '12px',
        background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.08))',
        border: '1px solid var(--qs-border, rgba(167, 139, 250, 0.25))',
        display: 'grid',
        gap: '0.65rem',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--qs-text)' }}>
            📦 Quick Stock Adjuster
          </span>
          <div style={{ fontSize: '0.75rem', color: 'var(--qs-text-muted)' }}>
            Tap <kbd style={{ padding: '0.1rem 0.35rem', background: 'var(--qs-surface, rgba(15, 23, 42, 0.4))', border: '1px solid var(--qs-border)', borderRadius: '4px', color: 'var(--qs-text)' }}>+</kbd> or <kbd style={{ padding: '0.1rem 0.35rem', background: 'var(--qs-surface, rgba(15, 23, 42, 0.4))', border: '1px solid var(--qs-border)', borderRadius: '4px', color: 'var(--qs-text)' }}>−</kbd> to adjust single units or choose a restock batch preset:
          </div>
        </div>

        <span
          style={{
            fontSize: '0.76rem',
            fontWeight: 700,
            padding: '0.24rem 0.65rem',
            borderRadius: '999px',
            background: isOutOfStock
              ? 'rgba(239, 68, 68, 0.16)'
              : isLowStock
                ? 'rgba(245, 158, 11, 0.16)'
                : 'rgba(22, 163, 74, 0.16)',
            color: isOutOfStock ? '#f87171' : isLowStock ? '#fbbf24' : '#4ade80',
            border: `1px solid ${isOutOfStock ? 'rgba(248, 113, 113, 0.45)' : isLowStock ? 'rgba(251, 191, 36, 0.45)' : 'rgba(74, 222, 128, 0.45)'}`,
          }}
        >
          {isOutOfStock ? '● Out of Stock' : isLowStock ? `▲ Low Stock (${currentStock} remaining)` : `✓ In Stock (${currentStock} available)`}
        </span>
      </div>

      {feedback && (
        <div style={{ fontSize: '0.78rem', color: '#4ade80', fontWeight: 700 }}>{feedback}</div>
      )}
      {error && (
        <div style={{ fontSize: '0.78rem', color: '#f87171', fontWeight: 600 }}>⚠ {error}</div>
      )}

      {/* Primary Stepper Row & Batch Pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.55rem' }}>
        {/* Visual Stepper */}
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: 'var(--qs-surface, rgba(15, 23, 42, 0.45))',
            borderRadius: '8px',
            border: '1px solid var(--qs-border)',
            padding: '2px',
          }}
        >
          <button
            type="button"
            disabled={loading || currentStock <= 0}
            onClick={() => handleAdjust(-1, `Deducted 1 unit from ${productName}`)}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '6px',
              border: 'none',
              background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.14))',
              cursor: currentStock <= 0 ? 'not-allowed' : 'pointer',
              fontWeight: 800,
              fontSize: '1.1rem',
              color: 'var(--qs-text)',
            }}
            title="Deduct 1 unit"
          >
            −
          </button>
          <span
            style={{
              minWidth: '48px',
              textAlign: 'center',
              fontWeight: 800,
              fontSize: '1rem',
              fontFamily: 'monospace',
              color: isOutOfStock ? '#f87171' : 'var(--qs-text)',
            }}
          >
            {loading ? '…' : currentStock}
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={() => handleAdjust(1, `Added 1 unit to ${productName}`)}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '6px',
              border: 'none',
              background: 'var(--qs-surface-alt, rgba(139, 92, 246, 0.14))',
              cursor: 'pointer',
              fontWeight: 800,
              fontSize: '1.1rem',
              color: 'var(--qs-text)',
            }}
            title="Add 1 unit"
          >
            +
          </button>
        </div>

        {/* Batch Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
          {[5, 10, 25, 50].map((batch) => (
            <button
              key={batch}
              type="button"
              disabled={loading}
              onClick={() => handleAdjust(batch, `Batch restock +${batch} units to ${productName}`)}
              style={{
                fontSize: '0.78rem',
                fontWeight: 700,
                padding: '0.35rem 0.65rem',
                borderRadius: '8px',
                border: '1px solid var(--qs-border)',
                background: 'var(--qs-surface, rgba(15, 23, 42, 0.45))',
                color: 'var(--qs-text)',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              +{batch}
            </button>
          ))}
        </div>

        {/* 1-Tap Out of Stock Toggle */}
        <button
          type="button"
          disabled={loading}
          onClick={toggleOutOfStock}
          style={{
            marginLeft: 'auto',
            fontSize: '0.78rem',
            fontWeight: 700,
            padding: '0.35rem 0.85rem',
            borderRadius: '8px',
            border: isOutOfStock ? '1px solid rgba(74, 222, 128, 0.5)' : '1px solid rgba(248, 113, 113, 0.5)',
            background: isOutOfStock ? 'rgba(22, 163, 74, 0.16)' : 'rgba(239, 68, 68, 0.14)',
            color: isOutOfStock ? '#4ade80' : '#f87171',
            cursor: 'pointer',
          }}
        >
          {isOutOfStock ? '↻ Restock (+10 units)' : '✕ Mark Out of Stock'}
        </button>
      </div>
    </div>
  );
}
