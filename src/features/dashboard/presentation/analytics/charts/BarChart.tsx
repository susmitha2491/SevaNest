import React, { useState } from 'react';

export interface BarChartItem {
  label: string;
  value: number;
  subLabel?: string;
  color?: string;
}

interface BarChartProps {
  data: BarChartItem[];
  height?: number;
  valueFormatter?: (val: number) => string;
  emptyMessage?: string;
  ariaLabel?: string;
}

export const BarChart: React.FC<BarChartProps> = ({
  data,
  height = 200,
  valueFormatter = (val) => val.toLocaleString(),
  emptyMessage = 'No data recorded for this period',
  ariaLabel = 'Bar Chart',
}) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div
        style={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--color-text-secondary)',
          fontSize: 'var(--font-size-xs)',
          backgroundColor: 'var(--color-bg-app)',
          borderRadius: 'var(--radius-md)',
          border: '1px dashed var(--color-border)',
        }}
      >
        {emptyMessage}
      </div>
    );
  }

  const maxValue = Math.max(...data.map((d) => d.value), 1);
  const shouldRotateLabels = data.length > 5;
  const needsScrollableLayout = data.length > 6;
  const paddingLeft = shouldRotateLabels ? 44 : 8;
  const paddingRight = 12;
  const slotWidth = needsScrollableLayout ? 72 : (500 - paddingLeft - paddingRight) / data.length;
  const chartWidth = needsScrollableLayout ? paddingLeft + data.length * slotWidth + paddingRight : 500;
  const chartHeight = shouldRotateLabels ? Math.max(height, 224) : height;
  const paddingBottom = shouldRotateLabels ? 86 : 38;
  const paddingTop = 24;
  const plotHeight = chartHeight - paddingBottom - paddingTop;
  const plotWidth = chartWidth - paddingLeft - paddingRight;
  const barSpacing = plotWidth / data.length;
  const barWidth = Math.max(Math.min(barSpacing * 0.54, 48), 16);

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <div
        data-testid={needsScrollableLayout ? 'bar-chart-scroll-container' : undefined}
        tabIndex={needsScrollableLayout ? 0 : undefined}
        role={needsScrollableLayout ? 'region' : undefined}
        aria-label={needsScrollableLayout ? `${ariaLabel} (scrollable)` : undefined}
        style={{
          width: '100%',
          overflowX: needsScrollableLayout ? 'auto' : 'visible',
          overflowY: 'hidden',
        }}
      >
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          style={{
            width: '100%',
            minWidth: needsScrollableLayout ? `${chartWidth}px` : undefined,
            height: needsScrollableLayout ? `${chartHeight}px` : 'auto',
            display: 'block',
            overflow: 'visible',
          }}
          role="img"
          aria-label={ariaLabel}
        >
          {/* Subtle gridlines */}
          {[0, 0.5, 1].map((pct, idx) => {
            const y = paddingTop + plotHeight * (1 - pct);
            return (
              <line
                key={idx}
                x1={paddingLeft}
                y1={y}
                x2={chartWidth - paddingRight}
                y2={y}
                stroke="var(--color-border)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
            );
          })}

          {/* Bars */}
          {data.map((item, idx) => {
            const barHeight = maxValue > 0 ? (item.value / maxValue) * plotHeight : 0;
            const slotStart = paddingLeft + idx * barSpacing;
            const x = slotStart + (barSpacing - barWidth) / 2;
            const y = paddingTop + plotHeight - barHeight;
            const isHovered = hoveredIndex === idx;
            const barColor = item.color || 'var(--color-primary)';

            return (
              <g
                key={item.label + idx}
                data-testid={`bar-chart-item-${idx}`}
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ cursor: 'pointer' }}
              >
                <title>
                  {`${item.label}: ${valueFormatter(item.value)}${item.subLabel ? ` (${item.subLabel})` : ''}`}
                </title>
                {/* Background hover highlight */}
                <rect
                  x={slotStart}
                  y={paddingTop}
                  width={barSpacing}
                  height={plotHeight}
                  fill={isHovered ? 'rgba(15, 118, 110, 0.05)' : 'transparent'}
                  rx="4"
                />

                {/* Bar */}
                <rect
                  x={x}
                  y={item.value > 0 ? y : paddingTop + plotHeight - 2}
                  width={barWidth}
                  height={item.value > 0 ? barHeight : 2}
                  fill={barColor}
                  opacity={isHovered ? 1 : 0.88}
                  rx="3"
                  ry="3"
                />

                {/* Value label on top of bar */}
                <text
                  x={x + barWidth / 2}
                  y={item.value > 0 ? y - 5 : paddingTop + plotHeight - 6}
                  textAnchor="middle"
                  fill={isHovered ? 'var(--color-navy)' : 'var(--color-text-secondary)'}
                  fontSize="10"
                  fontWeight={isHovered ? 700 : 500}
                  fontFamily="inherit"
                >
                  {valueFormatter(item.value)}
                </text>

                {/* X-axis label */}
                {(() => {
                  const labelX = x + barWidth / 2;
                  const labelY = shouldRotateLabels ? paddingTop + plotHeight + 14 : chartHeight - 12;
                  const maxChars = shouldRotateLabels ? 15 : 12;
                  const truncatedLabel =
                    item.label.length > maxChars ? `${item.label.substring(0, maxChars - 2)}…` : item.label;
                  return (
                    <text
                      x={labelX}
                      y={labelY}
                      textAnchor={shouldRotateLabels ? 'end' : 'middle'}
                      transform={shouldRotateLabels ? `rotate(-35 ${labelX} ${labelY})` : undefined}
                      fill={isHovered ? 'var(--color-navy)' : 'var(--color-text-secondary)'}
                      fontSize={shouldRotateLabels ? '10' : '11'}
                      fontWeight={isHovered ? 600 : 400}
                      fontFamily="inherit"
                      aria-label={item.label}
                      data-full-label={item.label}
                    >
                      {truncatedLabel}
                    </text>
                  );
                })()}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Tooltip on hover */}
      {hoveredIndex !== null && data[hoveredIndex] && (
        <div
          style={{
            position: 'absolute',
            top: 4,
            right: 8,
            backgroundColor: 'var(--color-navy)',
            color: '#fff',
            padding: '4px 8px',
            borderRadius: 'var(--radius-sm)',
            fontSize: '11px',
            fontWeight: 600,
            pointerEvents: 'none',
            boxShadow: 'var(--shadow-md)',
            zIndex: 10,
          }}
        >
          {data[hoveredIndex].label}: {valueFormatter(data[hoveredIndex].value)}
          {data[hoveredIndex].subLabel && (
            <span style={{ opacity: 0.8, marginLeft: '4px', fontWeight: 400 }}>
              ({data[hoveredIndex].subLabel})
            </span>
          )}
        </div>
      )}
    </div>
  );
};
