import React, { useLayoutEffect, useRef, useState } from 'react';

interface AutoFitTextProps {
  children: React.ReactNode;
  minFontSize: number;
  maxFontSize: number;
  maxLines?: number;
  lineHeight?: number;
  step?: number;
  className?: string;
  style?: React.CSSProperties;
  as?: 'div' | 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'h4';
  title?: string;
  /** Optional key/dependency string to re-measure when inner structure changes */
  fitKey?: string | number;
  /** Layout axis for overflow check ('vertical' when writingMode is vertical-rl) */
  axis?: 'horizontal' | 'vertical';
}

/**
 * Dynamically adjusts font size between [minFontSize, maxFontSize]
 * so the content scales UP when space is plentiful and scales DOWN
 * cleanly when space is constrained (without overflowing or clipping).
 */
export const AutoFitText: React.FC<AutoFitTextProps> = ({
  children,
  minFontSize,
  maxFontSize,
  maxLines = 1,
  lineHeight = 1.2,
  step = 0.5,
  className = '',
  style,
  as = 'div',
  title,
  fitKey,
  axis = 'horizontal',
}) => {
  const ref = useRef<HTMLElement | null>(null);
  const [fontSize, setFontSize] = useState<number>(maxFontSize);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const min = Math.max(6, minFontSize);
    const max = Math.max(min, maxFontSize);

    if (axis === 'horizontal' && el.clientWidth <= 0) return;
    if (axis === 'vertical' && el.clientHeight <= 0) return;

    const isSingleHorizontalLine = axis === 'horizontal' && maxLines === 1;
    el.style.whiteSpace = isSingleHorizontalLine ? 'nowrap' : '';
    el.style.overflowWrap = isSingleHorizontalLine ? 'normal' : 'anywhere';
    el.style.wordBreak = isSingleHorizontalLine ? 'normal' : 'break-word';

    const fitsAtSize = (size: number): boolean => {
      el.style.fontSize = `${size}px`;
      el.style.lineHeight = String(lineHeight);

      if (axis === 'vertical') {
        const heightOk = el.scrollHeight <= el.clientHeight + 1.5;
        return heightOk;
      }

      const widthOk = el.scrollWidth <= el.clientWidth + 1;
      if (!widthOk) return false;

      if (maxLines > 0) {
        const maxAllowedHeight = size * lineHeight * maxLines + 3;
        if (el.scrollHeight > maxAllowedHeight) return false;
      }

      return true;
    };

    let low = min;
    let high = max;
    let best = min;

    if (fitsAtSize(max)) {
      best = max;
    } else {
      for (let i = 0; i < 14; i++) {
        const mid = Math.round(((low + high) / 2) / step) * step;
        if (fitsAtSize(mid)) {
          best = mid;
          low = mid + step;
        } else {
          high = mid - step;
        }
        if (high < low) break;
      }
      best = Math.max(min, Math.min(max, best));
    }

    el.style.fontSize = `${best}px`;
    el.style.lineHeight = String(lineHeight);
    setFontSize(best);
  }, [children, minFontSize, maxFontSize, maxLines, lineHeight, step, fitKey, axis]);

  const Component = as as any;
  const isSingleHorizontalLine = axis === 'horizontal' && maxLines === 1;

  return (
    <Component
      ref={ref}
      title={title}
      className={className}
      style={{
        ...style,
        fontSize: `${fontSize}px`,
        lineHeight,
        whiteSpace: isSingleHorizontalLine ? 'nowrap' : style?.whiteSpace,
        overflowWrap: isSingleHorizontalLine ? 'normal' : 'anywhere',
        wordBreak: isSingleHorizontalLine ? 'normal' : 'break-word',
      }}
    >
      {children}
    </Component>
  );
};
