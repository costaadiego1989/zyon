import type React from "react";

export const kickerStyle: React.CSSProperties = { color: "var(--color-text-faint)", font: "500 13px var(--font-sans)", letterSpacing: "normal", textTransform: "none" };
const panelHeaderStyle: React.CSSProperties = { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14, padding: "20px 20px 16px" };
export const panelTitleStyle: React.CSSProperties = { margin: "6px 0 0", color: "var(--color-text)", font: "600 16px var(--font-sans)", letterSpacing: "-0.01em" };

interface PanelHeaderProps {
  eyebrow: string;
  title: string;
  note?: string;
  trailing?: React.ReactNode;
}

export function PanelHeader({ eyebrow, title, note, trailing }: PanelHeaderProps) {
  return (
    <div className="finance-page__panel-header" style={panelHeaderStyle}>
      <div>
        <span style={kickerStyle}>{eyebrow}</span>
        <h2 style={panelTitleStyle}>{title}</h2>
      </div>
      {trailing ?? (note && (
        <span style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)" }}>{note}</span>
      ))}
    </div>
  );
}
