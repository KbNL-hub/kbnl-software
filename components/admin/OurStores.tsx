"use client"

import { FONT_SIZE } from "@/lib/constants"
import { usePolling } from "@/lib/hooks/usePolling"
import React, { useState, useEffect, useCallback, useRef } from "react"
import { supabase } from "@/lib/supabase"
import { apiMutate } from "@/lib/api-mutation"
import ModernInput from "@/components/ModernInput"
import { usePermissions } from "@/lib/PermissionContext"
import { invalidateStoreCache } from "@/lib/stores"
import { useBreakpoint } from "@/app/hooks/useBreakpoint"
import { usePagination } from "@/lib/hooks/usePagination"
import PaginationControls from "@/components/PaginationControls"

type StoreRow = {
  store_id: string
  store_name: string
  created_at: string
}

type OfficerInfo = {
  officer_id: string
  full_name: string
  phone_number: string | null
  store_name: string
}

type StockInfo = {
  store_name: string
  total_balance: number
  products: { product: string; balance: number }[]
}

type EditProductLine = {
  product: string
  current: number
  balance: string
  isNew: boolean
}

type StockAdjustment = {
  adjustment_id: string
  product: string
  previous_balance: number
  new_balance: number
  delta: number
  reason: string
  adjusted_by_name: string | null
  adjusted_by_role: string | null
  created_at: string
}

type PastVerification = {
  verification_id: string
  verification_session_id: string
  product: string
  system_balance: number
  physical_count: number
  discrepancy: number
  notes: string | null
  verified_at: string
}

type VerificationGroup = {
  key: string
  verified_at: string
  supervisor_name: string
  items: PastVerification[]
}

type ViewMode = "card" | "table"

export default function OurStores() {
  const bp = useBreakpoint()
  const isMobile = bp === "mobile"

  const { getAccess } = usePermissions()
  const canEdit = getAccess("our-stores").canEdit
  const canView = getAccess("our-stores").canView

  const [stores, setStores] = useState<StoreRow[]>([])
  const [officers, setOfficers] = useState<OfficerInfo[]>([])
  const [stockData, setStockData] = useState<StockInfo[]>([])
  const [allProducts, setAllProducts] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ViewMode>("card")

  const [showAddModal, setShowAddModal] = useState(false)
  const [showStockModal, setShowStockModal] = useState(false)
  const [editingStore, setEditingStore] = useState<StoreRow | null>(null)
  const [expandedStore, setExpandedStore] = useState<string | null>(null)

  const [newStoreName, setNewStoreName] = useState("")
  const [editProducts, setEditProducts] = useState<EditProductLine[]>([])
  const [adjustmentReason, setAdjustmentReason] = useState("")
  const [adjustmentHistory, setAdjustmentHistory] = useState<StockAdjustment[]>([])
  const [adjustmentHistoryError, setAdjustmentHistoryError] = useState("")
  const [historyLoading, setHistoryLoading] = useState(false)
  const [message, setMessage] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const [showVerificationModal, setShowVerificationModal] = useState(false)
  const [verificationStore, setVerificationStore] = useState<StoreRow | null>(null)
  const [verificationGroups, setVerificationGroups] = useState<VerificationGroup[]>([])
  const [verificationLoading, setVerificationLoading] = useState(false)
  const [expandedVerificationGroups, setExpandedVerificationGroups] = useState<Set<string>>(new Set())

  const nameRef = useRef<HTMLInputElement>(null)
  // Guards the adjustment history against a slow response for a store the
  // admin has already navigated away from.
  const historyRequestRef = useRef(0)

  const loadAll = useCallback(async (showLoader = true) => {
    if (showLoader) setLoading(true)

    const [storesRes, officersRes, stockRes, productsRes] = await Promise.all([
      supabase.from("stores").select("store_id, store_name, created_at").order("store_name"),
      supabase.from("store_officers").select("officer_id, full_name, phone_number, store_name").eq("status", "Active"),
      supabase.from("store_stock").select("store_name, product, balance"),
      supabase.rpc("get_products"),
    ])

    setStores(storesRes.data || [])
    setOfficers(officersRes.data || [])
    if (productsRes.data) setAllProducts(productsRes.data.map((r: { value: string }) => r.value))

    const stockMap = new Map<string, { product: string; balance: number }[]>()
    for (const row of stockRes.data || []) {
      const arr = stockMap.get(row.store_name) || []
      arr.push({ product: row.product, balance: row.balance })
      stockMap.set(row.store_name, arr)
    }

    const aggregated: StockInfo[] = []
    for (const [storeName, products] of stockMap) {
      aggregated.push({
        store_name: storeName,
        total_balance: products.reduce((sum, p) => sum + p.balance, 0),
        products,
      })
    }
    setStockData(aggregated)
    setLoading(false)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadAll()
  }, [loadAll])

  usePolling(() => loadAll(false), 120000)

  function closeModals() {
    historyRequestRef.current++
    setShowAddModal(false)
    setShowStockModal(false)
    setEditingStore(null)
    setNewStoreName("")
    setEditProducts([])
    setAdjustmentReason("")
    setAdjustmentHistory([])
    setAdjustmentHistoryError("")
    setMessage("")
  }

  function getOfficer(storeName: string) {
    return officers.find(o => o.store_name === storeName)
  }

  function getStock(storeName: string) {
    return stockData.find(s => s.store_name === storeName)
  }

  async function handleAddStore() {
    if (!canEdit) return
    if (!newStoreName.trim()) return setMessage("Store name is required")

    const trimmed = newStoreName.trim()
    if (stores.some(s => s.store_name.toLowerCase() === trimmed.toLowerCase())) {
      return setMessage("A store with this name already exists")
    }

    setSubmitting(true)
    try {
      const { error } = await apiMutate("admin", {
        action: "insert",
        table: "stores",
        data: { store_name: trimmed },
      })
      if (error) {
        setMessage("Failed to add store")
        return
      }
      invalidateStoreCache()
      closeModals()
      loadAll()
    } catch {
      setMessage("Network error, please try again")
    } finally {
      setSubmitting(false)
    }
  }

  function openStockModal(store: StoreRow) {
    const stock = getStock(store.store_name)
    setEditingStore(store)
    const lines = (stock?.products || []).map(p => ({
      product: p.product,
      current: p.balance,
      balance: String(p.balance),
      isNew: false,
    }))
    setEditProducts(lines.length > 0 ? lines : [{ product: "", current: 0, balance: "", isNew: true }])
    setAdjustmentReason("")
    setAdjustmentHistory([])
    setAdjustmentHistoryError("")
    setShowStockModal(true)
    setMessage("")
    fetchAdjustmentHistory(store.store_name)
  }

  async function fetchAdjustmentHistory(storeName: string) {
    const requestId = ++historyRequestRef.current
    setHistoryLoading(true)
    setAdjustmentHistoryError("")
    const { data, error } = await supabase
      .from("store_stock_adjustments")
      .select("adjustment_id, product, previous_balance, new_balance, delta, reason, adjusted_by_name, adjusted_by_role, created_at")
      .eq("store_name", storeName)
      .order("created_at", { ascending: false })
      .limit(25)

    // A newer request (or a closed modal) makes this response stale.
    if (requestId !== historyRequestRef.current) return

    if (error) {
      console.error("Failed to load stock adjustment history", error)
      setAdjustmentHistory([])
      setAdjustmentHistoryError("Adjustment history could not be loaded.")
    } else {
      setAdjustmentHistory((data || []) as StockAdjustment[])
    }
    setHistoryLoading(false)
  }

  async function fetchVerificationHistory(storeName: string) {
    setVerificationLoading(true)
    try {
      const PAGE_SIZE = 500
      let offset = 0
      let allRows: Record<string, unknown>[] = []

      while (true) {
        const { data } = await supabase
          .from("stock_verifications")
          .select("verification_id, verification_session_id, product, system_balance, physical_count, discrepancy, notes, verified_at, supervisor_id")
          .eq("store_name", storeName)
          .order("verified_at", { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1)

        if (!data || data.length === 0) break
        allRows = allRows.concat(data)
        if (data.length < PAGE_SIZE) break
        offset += PAGE_SIZE
      }

      const rows = allRows

      const supervisorIds = [...new Set(rows.map((r: Record<string, unknown>) => r.supervisor_id as string).filter(Boolean))]
      const supervisorMap: Record<string, string> = {}
      if (supervisorIds.length > 0) {
        const { data: supervisors } = await supabase
          .from("store_supervisors")
          .select("supervisor_id, full_name")
          .in("supervisor_id", supervisorIds)
        supervisors?.forEach((s: { supervisor_id: string; full_name: string }) => {
          supervisorMap[s.supervisor_id] = s.full_name
        })
      }

      const groupMap = new Map<string, VerificationGroup>()
      for (const row of rows) {
        const key = (row.verification_session_id as string) || (row.verification_id as string)
        const existing = groupMap.get(key)
        const item: PastVerification = {
          verification_id: row.verification_id as string,
          verification_session_id: row.verification_session_id as string,
          product: row.product as string,
          system_balance: row.system_balance as number,
          physical_count: row.physical_count as number,
          discrepancy: row.discrepancy as number,
          notes: row.notes as string | null,
          verified_at: row.verified_at as string,
        }
        if (existing) {
          existing.items.push(item)
        } else {
          groupMap.set(key, {
            key,
            verified_at: row.verified_at as string,
            supervisor_name: supervisorMap[row.supervisor_id as string] || "Unknown",
            items: [item],
          })
        }
      }
      setVerificationGroups([...groupMap.values()])
    } catch {
      setVerificationGroups([])
    } finally {
      setVerificationLoading(false)
    }
  }

  function openVerificationModal(store: StoreRow) {
    setVerificationStore(store)
    setExpandedVerificationGroups(new Set())
    setShowVerificationModal(true)
    fetchVerificationHistory(store.store_name)
  }

  async function handleSaveStock() {
    if (!canEdit || !editingStore) return

    const reason = adjustmentReason.trim()
    if (reason.length < 5) {
      return setMessage("Enter a reason of at least 5 characters so this adjustment is auditable")
    }

    const valid = editProducts.filter(p => p.product.trim() && p.balance.trim() !== "")
    if (valid.length === 0) return setMessage("Enter a new balance for at least one product")

    const seen = new Set<string>()
    for (const line of valid) {
      const product = line.product.trim()
      const key = product.toLowerCase()
      if (seen.has(key)) {
        return setMessage(`${product} appears more than once`)
      }
      seen.add(key)
      if (!/^\d+$/.test(line.balance.trim())) {
        return setMessage(`Enter a whole number of bags for ${product}`)
      }
    }

    const adjustments = valid
      .filter(line => parseInt(line.balance, 10) !== line.current)
      .map(line => ({
        product: line.product.trim(),
        new_balance: parseInt(line.balance, 10),
      }))

    if (adjustments.length === 0) {
      return setMessage("Every new balance matches the current balance, so there is nothing to post")
    }

    setSubmitting(true)
    setMessage("")
    try {
      const { error } = await apiMutate("finance", {
        action: "rpc",
        function: "adjust_store_stock_batch",
        params: {
          p_store: editingStore.store_name,
          p_adjustments: adjustments,
          p_reason: reason,
        },
      })
      if (error) {
        setMessage(error)
        return
      }
      closeModals()
      await loadAll(false)
    } catch {
      setMessage("Network error, please try again")
    } finally {
      setSubmitting(false)
    }
  }

  const { page, setPage, totalPages, paginatedItems, totalItems } = usePagination(stores)

  if (!canView) return null

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "12px 14px",
    boxSizing: "border-box",
    borderRadius: 8,
    border: "1px solid #e2e8f0",
    // 16px on a phone stops iOS Safari from zooming the field on focus, which
    // otherwise blows the modal layout out of the viewport.
    fontSize: isMobile ? 16 : FONT_SIZE.base,
    background: "white",
    color: "#0f172a",
    minHeight: 48,
    transition: "border-color 0.2s ease",
  }

  const labelStyle: React.CSSProperties = {
    display: "block",
    marginBottom: 6,
    color: "#475569",
    fontSize: FONT_SIZE.sm,
    fontWeight: 500,
  }

  // Lines that will actually move stock. Used to label and enable the submit
  // button, so the admin can see the size of the batch before posting it.
  const pendingChanges = editProducts.filter(
    (line) =>
      line.product.trim() !== "" &&
      /^\d+$/.test(line.balance.trim()) &&
      parseInt(line.balance, 10) !== line.current,
  ).length

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#f8fafc",
        padding: isMobile ? "16px" : "32px",
        fontFamily: "'Inter', sans-serif",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          flexDirection: isMobile ? "column" : "row",
          justifyContent: "space-between",
          alignItems: isMobile ? "flex-start" : "center",
          gap: 16,
          marginBottom: 32,
        }}
      >
        <div>
          <h1
            style={{
              margin: 0,
              color: "#0f172a",
              fontSize: isMobile ? FONT_SIZE["2xl"] : FONT_SIZE["3xl"],
              fontWeight: 700,
              letterSpacing: "-0.5px",
            }}
          >
            Our Stores
          </h1>
          <p
            style={{
              margin: "8px 0 0",
              color: "#64748b",
              fontSize: FONT_SIZE.base,
            }}
          >
            View and manage all store locations, officers, and stock balances.
          </p>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            width: isMobile ? "100%" : "auto",
          }}
        >
          {/* View Toggle */}
          {stores.length > 0 && (
            <div
              style={{
                display: "flex",
                background: "white",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: 4,
                gap: 0,
              }}
            >
              <button
                onClick={() => setViewMode("card")}
                style={{
                  padding: "8px 12px",
                  background: viewMode === "card" ? "#0070f3" : "transparent",
                  color: viewMode === "card" ? "white" : "#64748b",
                  border: "none",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: FONT_SIZE.xs,
                  fontWeight: 600,
                  transition: "all 0.2s ease",
                  minWidth: 44,
                  height: 40,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                title="Card view"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z" />
                </svg>
              </button>
              <button
                onClick={() => setViewMode("table")}
                style={{
                  padding: "8px 12px",
                  background: viewMode === "table" ? "#0070f3" : "transparent",
                  color: viewMode === "table" ? "white" : "#64748b",
                  border: "none",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: FONT_SIZE.xs,
                  fontWeight: 600,
                  transition: "all 0.2s ease",
                  minWidth: 44,
                  height: 40,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                title="Table view"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3 4h18v2H3V4zm0 7h18v2H3v-2zm0 7h18v2H3v-2z" />
                </svg>
              </button>
            </div>
          )}

          {/* Add Store Button */}
          {canEdit && (
            <button
              onClick={() => {
                setShowAddModal(true)
                setMessage("")
              }}
              style={{
                padding: isMobile ? "10px 16px" : "12px 20px",
                background: "#0070f3",
                color: "white",
                border: "none",
                borderRadius: 8,
                cursor: "pointer",
                fontWeight: 600,
                fontSize: FONT_SIZE.md,
                flex: isMobile ? 1 : "0 0 auto",
                boxShadow: "0 4px 12px rgba(0, 112, 243, 0.2)",
                transition: "all 0.2s ease",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                minHeight: 40,
                whiteSpace: "nowrap",
              }}
              onMouseEnter={(e) => {
                if (!isMobile) (e.currentTarget.style.transform = "translateY(-2px)")
              }}
              onMouseLeave={(e) => {
                if (!isMobile) (e.currentTarget.style.transform = "none")
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2c5.5 0 10 4.5 10 10s-4.5 10-10 10S2 17.5 2 12 6.5 2 12 2m0 2c-4.4 0-8 3.6-8 8s3.6 8 8 8 8-3.6 8-8-3.6-8-8-8m3.5 9h-3v3h-1v-3h-3v-1h3v-3h1v3h3v1z" />
              </svg>
              Add Store
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "64px 0" }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: "50%",
              border: "3px solid #e2e8f0",
              borderTopColor: "#0070f3",
              animation: "spin 1s linear infinite",
            }}
          />
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      ) : stores.length === 0 ? (
        <div
          style={{
            textAlign: "center",
            padding: "64px 24px",
            background: "white",
            borderRadius: 12,
            border: "1px solid #e2e8f0",
            boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              background: "#f1f5f9",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              margin: "0 auto 16px",
            }}
          >
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
          </div>
          <h3
            style={{
              margin: "0 0 8px",
              color: "#0f172a",
              fontSize: FONT_SIZE.xl,
              fontWeight: 600,
            }}
          >
            No stores yet
          </h3>
          <p
            style={{
              color: "#64748b",
              fontSize: FONT_SIZE.base,
              margin: "0 0 24px",
              maxWidth: 400,
              marginLeft: "auto",
              marginRight: "auto",
            }}
          >
            Add your first store to get started. Stores will appear here with their assigned officers and stock balances.
          </p>
          {canEdit && (
            <button
              onClick={() => {
                setShowAddModal(true)
                setMessage("")
              }}
              style={{
                padding: "10px 20px",
                background: "white",
                color: "#0f172a",
                border: "1px solid #cbd5e1",
                borderRadius: 8,
                cursor: "pointer",
                fontWeight: 500,
                fontSize: FONT_SIZE.base,
                transition: "all 0.2s ease",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "#f8fafc" }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "white" }}
            >
              Add First Store
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Card View */}
          {viewMode === "card" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {paginatedItems.map((store) => {
                const officer = getOfficer(store.store_name)
                const stock = getStock(store.store_name)
                return (
                  <div
                    key={store.store_id}
                    style={{
                      background: "white",
                      borderRadius: 12,
                      padding: 16,
                      border: "1px solid #e2e8f0",
                      boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)",
                      transition: "all 0.2s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.08)"
                      e.currentTarget.style.borderColor = "#cbd5e1"
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.boxShadow = "0 1px 3px rgba(0, 0, 0, 0.05)"
                      e.currentTarget.style.borderColor = "#e2e8f0"
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                        <div
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: 10,
                            background: "#f0f7ff",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0070f3" strokeWidth="2">
                            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                            <polyline points="9 22 9 12 15 12 15 22" />
                          </svg>
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <h3
                            style={{
                              margin: 0,
                              color: "#0f172a",
                              fontSize: FONT_SIZE.lg,
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {store.store_name}
                          </h3>
                        </div>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingLeft: 50 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                          </svg>
                          <span style={{ color: "#64748b", fontSize: FONT_SIZE.sm }}>
                            {officer ? (
                              <span>
                                <span style={{ color: "#0f172a", fontWeight: 500 }}>{officer.full_name}</span>
                                {officer.phone_number && (
                                  <span style={{ marginLeft: 6, color: "#94a3b8" }}>
                                    {officer.phone_number}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span style={{ fontStyle: "italic", color: "#94a3b8" }}>Unassigned</span>
                            )}
                          </span>
                        </div>

                        {stock && stock.products.length > 0 ? (
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={expandedStore === store.store_name}
                            onClick={() => setExpandedStore(expandedStore === store.store_name ? null : store.store_name)}
                            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setExpandedStore(expandedStore === store.store_name ? null : store.store_name) } }}
                            style={{
                              padding: "8px 12px", borderRadius: 8, cursor: "pointer",
                              background: expandedStore === store.store_name ? "#f0f7ff" : "#f8fafc",
                              border: `1px solid ${expandedStore === store.store_name ? "#bfdbfe" : "#e2e8f0"}`,
                              transition: "all 0.2s ease", marginTop: 4,
                            }}
                            onMouseEnter={e => { if (expandedStore !== store.store_name) e.currentTarget.style.background = "#f1f5f9" }}
                            onMouseLeave={e => { if (expandedStore !== store.store_name) e.currentTarget.style.background = "#f8fafc" }}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                                    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                                    <line x1="7" y1="7" x2="7.01" y2="7" />
                                  </svg>
                                  <span style={{ color: "#0f172a", fontWeight: 600, fontSize: FONT_SIZE.md }}>
                                    {stock.total_balance.toLocaleString()}
                                  </span>
                                  <span style={{ color: "#64748b", fontSize: FONT_SIZE.sm }}>bags</span>
                                </span>
                              </div>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" style={{ transform: expandedStore === store.store_name ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", flexShrink: 0 }}>
                                <polyline points="6 9 12 15 18 9" />
                              </svg>
                            </div>
                            <div style={{ fontSize: FONT_SIZE.xs, color: "#94a3b8", marginTop: 2 }}>
                              {stock.products.length} product{stock.products.length !== 1 ? "s" : ""}
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px", fontSize: FONT_SIZE.sm, color: "#94a3b8", fontStyle: "italic" }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2">
                              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                              <line x1="7" y1="7" x2="7.01" y2="7" />
                            </svg>
                            No stock
                          </div>
                        )}

                        {expandedStore === store.store_name && stock && stock.products.length > 0 && (
                          <div style={{ marginTop: 6, padding: "10px 12px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                            {stock.products.map(p => (
                              <div key={p.product} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", fontSize: FONT_SIZE.xs, borderBottom: "1px dashed #e2e8f0" }}>
                                <span style={{ color: "#475569" }}>{p.product}</span>
                                <span style={{ fontWeight: 600, color: "#0f172a" }}>{p.balance.toLocaleString()} bags</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* CTAs Row */}
                    <div style={{ display: "flex", gap: 8, marginTop: 12, paddingTop: 12, borderTop: "1px solid #e2e8f0", paddingLeft: 50, flexWrap: "wrap" }}>
                      {canEdit && (
                        <button
                          onClick={() => openStockModal(store)}
                          style={{
                            padding: "8px 16px",
                            background: "white",
                            color: "#0070f3",
                            border: "1px solid #0070f3",
                            borderRadius: 8,
                            cursor: "pointer",
                            fontWeight: 600,
                            fontSize: FONT_SIZE.sm,
                            transition: "all 0.2s ease",
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = "#f0f7ff"
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = "white"
                          }}
                        >
                          Adjust Stock
                        </button>
                      )}
                      <button
                        onClick={() => openVerificationModal(store)}
                        style={{
                          padding: "8px 16px",
                          background: "transparent",
                          color: "#64748b",
                          border: "1px solid #e2e8f0",
                          borderRadius: 8,
                          cursor: "pointer",
                          fontWeight: 500,
                          fontSize: FONT_SIZE.sm,
                          transition: "all 0.2s ease",
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = "#f8fafc"
                          e.currentTarget.style.borderColor = "#cbd5e1"
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "transparent"
                          e.currentTarget.style.borderColor = "#e2e8f0"
                        }}
                      >
                        Verification History
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Table View */}
          {viewMode === "table" && (
            <div
              style={{
                background: "white",
                borderRadius: 12,
                border: "1px solid #e2e8f0",
                boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)",
                overflowX: "auto",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
                <thead>
                  <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0" }}>
                    {["Store Name", "Assigned Officer", "Phone", "Stock Balance", "Actions"].map(
                      (header) => (
                        <th
                          key={header}
                          style={{
                            padding: "12px 16px",
                            fontWeight: 600,
                            fontSize: FONT_SIZE.xs,
                            color: "#64748b",
                            textTransform: "uppercase",
                            letterSpacing: "0.5px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {header}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paginatedItems.map((store, idx) => {
                    const officer = getOfficer(store.store_name)
                    const stock = getStock(store.store_name)
                    const isExpanded = expandedStore === store.store_name
                    return (
                      <React.Fragment key={store.store_id}>
                      <tr
                        style={{
                          borderBottom: idx === stores.length - 1 ? "none" : "1px solid #e2e8f0",
                          transition: "background 0.2s ease",
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = "#f8fafc")}
                        onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                      >
                        <td style={{ padding: "12px 16px", fontSize: FONT_SIZE.base, fontWeight: 600, color: "#0f172a", whiteSpace: "nowrap" }}>
                          {store.store_name}
                        </td>
                        <td style={{ padding: "12px 16px", fontSize: FONT_SIZE.base, color: officer ? "#0f172a" : "#94a3b8", fontStyle: officer ? "normal" : "italic" }}>
                          {officer ? officer.full_name : "Unassigned"}
                        </td>
                        <td style={{ padding: "12px 16px", fontSize: FONT_SIZE.base, color: "#64748b" }}>
                          {officer?.phone_number || "—"}
                        </td>
                        <td
                          role="button"
                          tabIndex={0}
                          aria-expanded={expandedStore === store.store_name}
                          style={{ padding: "12px 16px", fontSize: FONT_SIZE.base, fontWeight: 600, color: "#0f172a", cursor: stock && stock.total_balance > 0 ? "pointer" : "default" }}
                          onClick={() => { if (stock && stock.total_balance > 0) setExpandedStore(expandedStore === store.store_name ? null : store.store_name) }}
                          onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && stock && stock.total_balance > 0) { e.preventDefault(); setExpandedStore(expandedStore === store.store_name ? null : store.store_name) } }}
                        >
                          {stock && stock.total_balance > 0 ? (
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                              <span>
                                {stock.total_balance.toLocaleString()}
                                <span style={{ fontWeight: 400, color: "#64748b", marginLeft: 4 }}>bags</span>
                              </span>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2" style={{ transform: expandedStore === store.store_name ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", flexShrink: 0 }}>
                                <polyline points="6 9 12 15 18 9" />
                              </svg>
                            </div>
                          ) : (
                            <span style={{ color: "#94a3b8", fontStyle: "italic", fontWeight: 400 }}>—</span>
                          )}
                        </td>
                        <td style={{ padding: "12px 16px" }}>
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {canEdit && (
                              <button
                                onClick={() => openStockModal(store)}
                                style={{
                                  padding: "6px 14px",
                                  background: "white",
                                  color: "#0070f3",
                                  border: "1px solid #0070f3",
                                  borderRadius: 6,
                                  cursor: "pointer",
                                  fontWeight: 600,
                                  fontSize: FONT_SIZE.xs,
                                  transition: "all 0.2s ease",
                                  whiteSpace: "nowrap",
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = "#f0f7ff" }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = "white" }}
                              >
                                Adjust Stock
                              </button>
                            )}
                            <button
                              onClick={() => openVerificationModal(store)}
                              style={{
                                padding: "6px 14px",
                                background: "transparent",
                                color: "#64748b",
                                border: "1px solid #e2e8f0",
                                borderRadius: 6,
                                cursor: "pointer",
                                fontWeight: 500,
                                fontSize: FONT_SIZE.xs,
                                transition: "all 0.2s ease",
                                whiteSpace: "nowrap",
                              }}
                              onMouseEnter={(e) => { e.currentTarget.style.background = "#f8fafc"; e.currentTarget.style.borderColor = "#cbd5e1" }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.borderColor = "#e2e8f0" }}
                            >
                              Verification History
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && stock && stock.products.length > 0 && (
                        <tr>
                          <td colSpan={5} style={{ padding: "0 16px 12px" }}>
                            <div style={{ padding: "10px 12px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                              {stock.products.map(p => (
                                <div key={p.product} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontSize: FONT_SIZE.xs, borderBottom: "1px dashed #e2e8f0" }}>
                                  <span style={{ color: "#475569" }}>{p.product}</span>
                                  <span style={{ fontWeight: 600, color: "#0f172a" }}>{p.balance.toLocaleString()} bags</span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {stores.length > 0 && (
        <PaginationControls page={page} totalPages={totalPages} totalItems={totalItems} onPageChange={setPage} />
      )}

      {/* Add Store Modal */}
      {showAddModal && (
        <div
          onClick={closeModals}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              borderRadius: 16,
              padding: 32,
              width: "100%",
              maxWidth: 420,
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
              <h3 style={{ margin: 0, color: "#0f172a", fontSize: FONT_SIZE.xl, fontWeight: 700 }}>
                Add New Store
              </h3>
              <button
                onClick={closeModals}
                style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 4 }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 24 }}>
              <div>
                <label style={labelStyle}>Store Name *</label>
                <ModernInput
                  ref={nameRef}
                  type="text"
                  placeholder="e.g. Lagos Outlet"
                  value={newStoreName}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewStoreName(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </div>

            {message && (
              <div
                style={{
                  padding: 12,
                  background: "#fef2f2",
                  borderLeft: "4px solid #ef4444",
                  borderRadius: 4,
                  marginBottom: 24,
                  color: "#b91c1c",
                  fontSize: FONT_SIZE.sm,
                }}
              >
                {message}
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button
                onClick={closeModals}
                style={{
                  padding: "12px 16px",
                  background: "white",
                  border: "1px solid #cbd5e1",
                  color: "#475569",
                  borderRadius: 8,
                  cursor: "pointer",
                  fontWeight: 700,
                  fontSize: 15,
                  minHeight: 44,
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleAddStore}
                disabled={submitting}
                style={{
                  padding: "12px 16px",
                  background: "#0070f3",
                  color: "white",
                  border: "none",
                  borderRadius: 8,
                  cursor: submitting ? "not-allowed" : "pointer",
                  fontWeight: 700,
                  fontSize: 15,
                  minHeight: 44,
                  opacity: submitting ? 0.7 : 1,
                }}
              >
                {submitting ? "Adding..." : "Add Store"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {showStockModal && editingStore && (
        <div
          onClick={closeModals}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: isMobile ? 12 : 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              borderRadius: isMobile ? 14 : 16,
              padding: isMobile ? 16 : 32,
              width: "100%",
              maxWidth: 620,
              // 100% of the padded overlay keeps the sheet inside the visible
              // area on a phone, including when the keyboard is open.
              maxHeight: isMobile ? "100%" : "90vh",
              overflowY: "auto",
              overscrollBehavior: "contain",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: isMobile ? 14 : 20 }}>
              <div style={{ minWidth: 0 }}>
                <h3 style={{ margin: 0, color: "#0f172a", fontSize: FONT_SIZE.xl, fontWeight: 700 }}>
                  Stock Adjustment
                </h3>
                <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: FONT_SIZE.sm, wordBreak: "break-word" }}>
                  {editingStore.store_name}
                </p>
              </div>
              <button
                onClick={closeModals}
                aria-label="Close"
                style={{
                  background: "none",
                  border: "none",
                  color: "#94a3b8",
                  cursor: "pointer",
                  padding: 4,
                  flexShrink: 0,
                  // A finger needs more than the 20px glyph to hit.
                  minWidth: 44,
                  minHeight: 44,
                  marginTop: -10,
                  marginRight: -10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div
              style={{
                padding: "10px 14px",
                background: "#f0f7ff",
                border: "1px solid #d6e9ff",
                borderRadius: 8,
                color: "#1e4f7a",
                fontSize: FONT_SIZE.sm,
                lineHeight: 1.5,
                marginBottom: isMobile ? 14 : 20,
              }}
            >
              Adjust the stock balance for each product. Stock
              keeps moving while this window is open, so the software locks each row before it edits.
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 22 }}>
              {editProducts.map((line, idx) => {
                const trimmed = line.balance.trim()
                const parsed = /^\d+$/.test(trimmed) ? parseInt(trimmed, 10) : NaN
                const hasValue = trimmed !== ""
                const delta = Number.isNaN(parsed) ? null : parsed - line.current
                const positive = delta !== null && delta > 0

                return (
                  <div
                    key={idx}
                    style={{
                      border: `1.5px solid ${hasValue ? "#0070f3" : "#e2e8f0"}`,
                      background: hasValue ? "#f8fbff" : "white",
                      borderRadius: 12,
                      padding: isMobile ? 14 : 16,
                      transition: "border-color 0.15s ease, background 0.15s ease",
                    }}
                  >
                    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {line.isNew ? (
                          <select
                            aria-label="Product"
                            value={line.product}
                            onChange={(e) => {
                              const next = [...editProducts]
                              next[idx].product = e.target.value
                              setEditProducts(next)
                            }}
                            style={{
                              ...inputStyle,
                              appearance: "none",
                              background: "#f9f9f9 url(\"data:image/svg+xml,%3Csvg width='12' height='8' viewBox='0 0 12 8' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1.5L6 6.5L11 1.5' stroke='%23999' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 14px center",
                            }}
                          >
                            <option value="">Select product</option>
                            {allProducts
                              .filter(p => !editProducts.some((other, otherIdx) => otherIdx !== idx && other.product === p))
                              .map((p) => (
                                <option key={p} value={p}>{p}</option>
                              ))}
                          </select>
                        ) : (
                          <div style={{ color: "#0f172a", fontWeight: 700, fontSize: FONT_SIZE.base, wordBreak: "break-word", lineHeight: 1.35 }}>
                            {line.product}
                          </div>
                        )}
                      </div>

                      {line.isNew && (
                        <button
                          onClick={() => setEditProducts(editProducts.filter((_, i) => i !== idx))}
                          title="Remove this product"
                          aria-label={`Remove ${line.product || "product"}`}
                          style={{
                            width: 44,
                            height: 44,
                            flexShrink: 0,
                            background: "#fef2f2",
                            border: "1px solid #fecaca",
                            borderRadius: 10,
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#ef4444",
                          }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      )}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginTop: 12 }}>
                      <span
                        style={{
                          color: "#64748b",
                          fontSize: FONT_SIZE.xs,
                          fontWeight: 600,
                          textTransform: "uppercase",
                          letterSpacing: "0.04em",
                        }}
                      >
                        Current balance
                      </span>
                      <span style={{ color: "#0f172a", fontWeight: 700, fontSize: FONT_SIZE.sm, whiteSpace: "nowrap" }}>
                        {line.isNew ? "Not stocked yet" : line.current.toLocaleString()}
                      </span>
                    </div>

                    <label style={{ ...labelStyle, marginTop: 12 }}>
                      New balance
                    </label>
                    <ModernInput
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="1"
                      placeholder="0"
                      aria-label={`New balance for ${line.product || "product"}`}
                      value={line.balance}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const next = [...editProducts]
                        next[idx].balance = e.target.value
                        setEditProducts(next)
                      }}
                      style={inputStyle}
                    />

                    <div style={{ marginTop: 8, minHeight: 22 }}>
                      {!hasValue ? (
                        <span style={{ color: "#94a3b8", fontSize: FONT_SIZE.xs, lineHeight: 1.45 }}>
                          Leave blank to keep {line.isNew ? "this product" : line.product} unchanged.
                        </span>
                      ) : delta === null ? (
                        <span style={{ color: "#b91c1c", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>
                          Enter a whole number of bags.
                        </span>
                      ) : delta === 0 ? (
                        <span style={{ color: "#64748b", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>
                          No change
                        </span>
                      ) : (
                        <span
                          style={{
                            display: "inline-block",
                            padding: "4px 10px",
                            borderRadius: 999,
                            background: positive ? "#ecfdf5" : "#fef2f2",
                            color: positive ? "#15803d" : "#b91c1c",
                            border: `1px solid ${positive ? "#bbf7d0" : "#fecaca"}`,
                            fontSize: FONT_SIZE.xs,
                            fontWeight: 700,
                          }}
                        >
                          {positive ? "+" : "−"}{Math.abs(delta!)} bags
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}

              <button
                onClick={() => setEditProducts([...editProducts, { product: "", current: 0, balance: "", isNew: true }])}
                style={{
                  padding: "14px 16px",
                  minHeight: 48,
                  background: "#f8fafc",
                  border: "1px dashed #cbd5e1",
                  borderRadius: 10,
                  cursor: "pointer",
                  color: "#475569",
                  fontWeight: 600,
                  fontSize: FONT_SIZE.base,
                  transition: "all 0.2s ease",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "#f1f5f9"
                  e.currentTarget.style.borderColor = "#94a3b8"
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "#f8fafc"
                  e.currentTarget.style.borderColor = "#cbd5e1"
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Add another product
              </button>
            </div>

            <div style={{ marginBottom: 22 }}>
              <label style={labelStyle}>Reason *</label>
              <ModernInput
                as="textarea"
                rows={3}
                maxLength={500}
                placeholder="e.g. Duplicate restock on 16 Nov — Supaset overstated by 800 bags"
                value={adjustmentReason}
                onChange={e => setAdjustmentReason(e.target.value)}
                style={{ ...inputStyle, minHeight: 84, resize: "vertical", fontFamily: "inherit" }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                <span style={{ color: "#94a3b8", fontSize: FONT_SIZE.xs }}>
                  Required. Stored with the adjustment and shown in the history below.
                </span>
                <span style={{ color: "#94a3b8", fontSize: FONT_SIZE.xs }}>{adjustmentReason.length}/500</span>
              </div>
            </div>

            {message && (
              <div
                style={{
                  padding: 12,
                  background: "#fef2f2",
                  borderLeft: "4px solid #ef4444",
                  borderRadius: 4,
                  marginBottom: 20,
                  color: "#b91c1c",
                  fontSize: FONT_SIZE.sm,
                }}
              >
                {message}
              </div>
            )}

            {pendingChanges === 0 && (
              <p style={{ margin: "0 0 10px", color: "#94a3b8", fontSize: FONT_SIZE.xs, textAlign: "center" }}>
                No changes yet — enter a new balance for at least one product.
              </p>
            )}

            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10 }}>
              <button
                onClick={closeModals}
                style={{
                  padding: "12px 16px",
                  background: "white",
                  border: "1px solid #cbd5e1",
                  color: "#475569",
                  borderRadius: 8,
                  cursor: "pointer",
                  fontWeight: 700,
                  fontSize: 15,
                  minHeight: 48,
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveStock}
                disabled={submitting || pendingChanges === 0}
                style={{
                  padding: "12px 16px",
                  background: "#0070f3",
                  color: "white",
                  border: "none",
                  borderRadius: 8,
                  cursor: submitting || pendingChanges === 0 ? "not-allowed" : "pointer",
                  fontWeight: 700,
                  fontSize: 15,
                  minHeight: 48,
                  opacity: submitting || pendingChanges === 0 ? 0.55 : 1,
                }}
              >
                {submitting
                  ? "Posting..."
                  : pendingChanges > 0
                    ? `Post ${pendingChanges} change${pendingChanges === 1 ? "" : "s"}`
                    : "Post adjustment"}
              </button>
            </div>

            <div style={{ marginTop: 28, paddingTop: 20, borderTop: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div style={{ color: "#0f172a", fontWeight: 700, fontSize: FONT_SIZE.base }}>
                  Recent adjustments
                </div>
                {historyLoading && (
                  <span style={{ color: "#94a3b8", fontSize: FONT_SIZE.xs }}>Loading…</span>
                )}
              </div>

              {adjustmentHistoryError ? (
                <p style={{ margin: 0, color: "#b91c1c", fontSize: FONT_SIZE.sm }}>
                  {adjustmentHistoryError}
                </p>
              ) : adjustmentHistory.length === 0 ? (
                <p style={{ margin: 0, color: "#94a3b8", fontSize: FONT_SIZE.sm }}>
                  No manual adjustments have been recorded for this store.
                </p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflowY: "auto" }}>
                  {adjustmentHistory.map((a) => (
                    <div
                      key={a.adjustment_id}
                      style={{
                        padding: "10px 12px",
                        background: "#f8fafc",
                        border: "1px solid #e2e8f0",
                        borderRadius: 8,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                        <span style={{ color: "#0f172a", fontWeight: 600, fontSize: FONT_SIZE.sm, wordBreak: "break-word", minWidth: 0 }}>
                          {a.product}
                        </span>
                        <span
                          style={{
                            color: a.delta > 0 ? "#15803d" : "#b91c1c",
                            fontWeight: 700,
                            fontSize: FONT_SIZE.sm,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {a.delta > 0 ? `+${a.delta}` : a.delta} bags
                        </span>
                      </div>
                      <div style={{ marginTop: 4, color: "#64748b", fontSize: FONT_SIZE.xs, wordBreak: "break-word", lineHeight: 1.45 }}>
                        {a.previous_balance.toLocaleString()} → {a.new_balance.toLocaleString()} ·{" "}
                        {new Date(a.created_at).toLocaleString()}
                      </div>
                      <div style={{ marginTop: 4, color: "#475569", fontSize: FONT_SIZE.xs, wordBreak: "break-word", lineHeight: 1.45 }}>
                        {a.reason}
                      </div>
                      <div style={{ marginTop: 2, color: "#94a3b8", fontSize: FONT_SIZE.xs }}>
                        {a.adjusted_by_name || "Unknown"}
                        {a.adjusted_by_role ? ` (${a.adjusted_by_role})` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Verification History Modal */}
      {showVerificationModal && verificationStore && (
        <div
          onClick={() => setShowVerificationModal(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "white",
              borderRadius: 16,
              padding: 32,
              width: "100%",
              maxWidth: 560,
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
              <div>
                <h3 style={{ margin: 0, color: "#0f172a", fontSize: FONT_SIZE.xl, fontWeight: 700 }}>
                  Verification History
                </h3>
                <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: FONT_SIZE.sm }}>
                  {verificationStore.store_name}
                </p>
              </div>
              <button
                onClick={() => setShowVerificationModal(false)}
                style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", padding: 4 }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {verificationLoading ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "48px 0" }}>
                <div style={{ width: 32, height: 32, borderRadius: "50%", border: "3px solid #e2e8f0", borderTopColor: "#0070f3", animation: "spin 1s linear infinite" }} />
                <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
              </div>
            ) : verificationGroups.length === 0 ? (
              <div style={{ textAlign: "center", padding: "48px 24px", background: "#f8fafc", borderRadius: 12, border: "1px dashed #cbd5e1" }}>
                <div style={{ width: 48, height: 48, background: "white", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2">
                    <path d="M9 11l3 3L22 4" />
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                  </svg>
                </div>
                <p style={{ color: "#64748b", fontSize: FONT_SIZE.base, margin: 0, fontWeight: 500 }}>No verification records yet.</p>
                <p style={{ color: "#94a3b8", fontSize: FONT_SIZE.sm, margin: "8px 0 0" }}>Stock verifications submitted by supervisors will appear here.</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {verificationGroups.map(group => {
                  const isExpanded = expandedVerificationGroups.has(group.key)
                  const matchedCount = group.items.filter(v => v.discrepancy === 0).length
                  const mismatchedCount = group.items.filter(v => v.discrepancy !== 0).length
                  return (
                    <div key={group.key} style={{ border: "1px solid #e2e8f0", borderRadius: 12, overflow: "hidden" }}>
                      <button
                        aria-expanded={isExpanded}
                        onClick={() => {
                          const next = new Set(expandedVerificationGroups)
                          if (next.has(group.key)) next.delete(group.key)
                          else next.add(group.key)
                          setExpandedVerificationGroups(next)
                        }}
                        style={{
                          width: "100%", padding: isMobile ? "14px 16px" : "16px 20px",
                          background: isExpanded ? "#f8fafc" : "white",
                          border: "none", borderBottom: isExpanded ? "1px solid #e2e8f0" : "none",
                          cursor: "pointer", textAlign: "left",
                          display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <svg
                            width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2"
                            style={{ flexShrink: 0, transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 0.2s" }}
                          >
                            <polyline points="9 18 15 12 9 6" />
                          </svg>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: FONT_SIZE.base, color: "#0f172a" }}>
                              {new Date(group.verified_at).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </div>
                            <div style={{ fontSize: FONT_SIZE.xs, color: "#94a3b8", marginTop: 2 }}>
                              <span>{group.supervisor_name}</span>
                              <span style={{ margin: "0 4px" }}>·</span>
                              <span>{group.items.length} product{group.items.length !== 1 ? "s" : ""}</span>
                              {matchedCount > 0 && <span style={{ color: "#16a34a" }}> · {matchedCount} matched</span>}
                              {mismatchedCount > 0 && <span style={{ color: "#dc2626" }}> · {mismatchedCount} mismatched</span>}
                            </div>
                          </div>
                        </div>
                      </button>
                      {isExpanded && (
                        <div style={{ padding: isMobile ? "12px 16px" : "12px 20px", display: "flex", flexDirection: "column", gap: 8, background: "#f8fafc" }}>
                          {group.items.map(v => (
                            <div key={v.verification_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "10px 14px", background: "white", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 600, fontSize: FONT_SIZE.base, color: "#0f172a" }}>{v.product}</div>
                                <div style={{ display: "flex", gap: 12, marginTop: 4, fontSize: FONT_SIZE.sm, color: "#64748b" }}>
                                  <span>System: <strong>{v.system_balance}</strong></span>
                                  <span>Physical: <strong>{v.physical_count}</strong></span>
                                </div>
                                {v.notes && <div style={{ marginTop: 4, fontSize: FONT_SIZE.xs, color: "#94a3b8", fontStyle: "italic" }}>{v.notes}</div>}
                              </div>
                              {v.discrepancy !== 0 && (
                                <span style={{
                                  padding: "4px 10px", borderRadius: 6, fontSize: FONT_SIZE.xs, fontWeight: 700, flexShrink: 0, marginLeft: 12,
                                  background: v.discrepancy > 0 ? "#ecfdf5" : "#fef2f2",
                                  color: v.discrepancy > 0 ? "#16a34a" : "#dc2626",
                                }}>
                                  {v.discrepancy > 0 ? "+" : ""}{v.discrepancy}
                                </span>
                              )}
                              {v.discrepancy === 0 && (
                                <span style={{ padding: "4px 10px", borderRadius: 6, fontSize: FONT_SIZE.xs, fontWeight: 700, background: "#ecfdf5", color: "#16a34a", flexShrink: 0, marginLeft: 12 }}>Matched</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
