"use client"

import { Icon } from "@iconify/react"
import { FONT_SIZE } from "@/lib/constants"

type Props = {
  value: boolean | null
  onChange?: (value: boolean) => void
  readOnly?: boolean
}

const OPTIONS = [
  {
    value: true,
    icon: "mdi:package-variant-closed-check",
    title: "Bags returned",
    description: "The bags are back in the store, so rejecting the sale restores them to stock.",
  },
  {
    value: false,
    icon: "mdi:truck-delivery-outline",
    title: "Bags did not return",
    description: "The bags left the store or this sale duplicates another record, so the stock stays deducted.",
  },
] as const

export default function StoreRejectionStockChoice({ value, onChange, readOnly = false }: Props) {
  if (readOnly) {
    const label = value === false
      ? "Bags did not return — the stock stayed deducted."
      : value === true
        ? "Bags returned — the stock was restored."
        : "Not recorded (legacy rejection). The old rule restored the stock."

    return (
      <div style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid #e2e8f0", background: "#f8fafc", marginBottom: 16 }}>
        <p style={{ margin: 0, fontSize: FONT_SIZE.xs, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.04em" }}>
          Stock effect
        </p>
        <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#0f172a", lineHeight: 1.45 }}>{label}</p>
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{ display: "block", marginBottom: 8, color: "#475569", fontSize: FONT_SIZE.sm, fontWeight: 600 }}>
        Did the bags come back to the store? *
      </label>

      <div role="radiogroup" aria-label="Did the rejected bags return to the store?" style={{ display: "grid", gap: 8 }}>
        {OPTIONS.map(option => {
          const selected = value === option.value
          return (
            <button
              key={option.title}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange?.(option.value)}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                width: "100%",
                padding: "11px 12px",
                textAlign: "left",
                borderRadius: 10,
                border: selected ? "2px solid #0070f3" : "1.5px solid #e2e8f0",
                background: selected ? "#eff6ff" : "white",
                cursor: "pointer",
                transition: "border-color 0.15s, background 0.15s",
              }}
            >
              <Icon icon={option.icon} width={20} color={selected ? "#0070f3" : "#64748b"} style={{ marginTop: 1, flexShrink: 0 }} />
              <span style={{ flex: 1 }}>
                <span style={{ display: "block", color: "#0f172a", fontSize: FONT_SIZE.sm, fontWeight: 700 }}>{option.title}</span>
                <span style={{ display: "block", marginTop: 2, color: "#64748b", fontSize: FONT_SIZE.xs, lineHeight: 1.45 }}>{option.description}</span>
              </span>
              <Icon
                icon={selected ? "mdi:check-circle" : "mdi:circle-outline"}
                width={18}
                color={selected ? "#0070f3" : "#cbd5e1"}
                style={{ marginTop: 1, flexShrink: 0 }}
              />
            </button>
          )
        })}
      </div>

      <p style={{ margin: "8px 0 0", color: "#64748b", fontSize: FONT_SIZE.xs, lineHeight: 1.45 }}>
        Rejecting a duplicate does not mean the bags came back. If they left the store, choose <strong>Bags did not return</strong> so the stock stays deducted.
      </p>
    </div>
  )
}
