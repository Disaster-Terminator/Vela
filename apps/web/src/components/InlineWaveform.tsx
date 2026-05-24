import React, { CSSProperties } from 'react';

export interface InlineWaveformProps {
  levels: number[];
  active: boolean;
  label: string;
}

export function InlineWaveform({ levels, active, label }: InlineWaveformProps) {
  const bars = Array.from({ length: 12 }, (_, i) => levels[i] || 0);

  return (
    <span
      className="inline-waveform"
      aria-label={label}
      data-active={active ? "true" : "false"}
    >
      {bars.map((level, index) => {
        const clampedLevel = Math.max(0, Math.min(100, level));
        return (
          <span
            key={index}
            className="inline-waveform-bar"
            style={{ "--level": String(clampedLevel) } as CSSProperties}
          />
        );
      })}
    </span>
  );
}
