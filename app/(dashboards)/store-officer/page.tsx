"use client"

import Image from "next/image"
import React from "react"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { apiMutate } from "@/lib/api-mutation"
import RoleSwitcher from "@/components/RoleSwitcher"
import { formatAmount, parseAmount } from "@/lib/formatAmount"
import { Icon } from "@iconify/react"
import CustomerSelector, { Customer } from "@/components/CustomerSelector"
import ReportModal from "@/components/ReportModal"
import StoreOfficerLoadOutNotice from "@/components/StoreOfficerLoadOutNotice"
import ModernInput from "@/components/ModernInput"
import ProfilePictureUpload from "@/components/ProfilePictureUpload"
import { FONT_SIZE, BANKS } from "@/lib/constants"
import { usePolling } from "@/lib/hooks/usePolling"
  import { saleDateWithTime } from "@/lib/date-utils"
  import dayjs from "dayjs"
import { FeaturedCard, StatCardComponent } from "@/components/shared/StatCards"
import { useBreakpoint } from "@/app/hooks/useBreakpoint"
import { requireDashboardRole } from "@/lib/auth-helpers"
import { Role } from "@/lib/roles"
import { formatDateTime, formatTime } from "@/lib/date-utils"
import { useStops } from "@/lib/hooks/useStops"
import { calculateStockBalances, TransactionEvent } from "@/lib/stock-utils"

type Officer = { officer_id: string; full_name: string; store_name: string; profile_picture_url?: string }

type PendingStop = {
  stop_id: string
  plate_number: string
  driver_name: string
  quantity_offloaded: number
  stop_time: string
  trip_id: string
  stop_type?: string | null
  store_name?: string | null
  dispute_reason?: string | null
  disputed_by_name?: string | null
}

type StockBalance = {
  product: string
  balance: number
}

type SaleItem = {
  product: string
  quantity: number
  price_per_bag: number | null
  company_price: number | null
  price_reason: string | null
}

type Sale = {
  sale_id: string
  items: SaleItem[]
  total_amount: number | null
  total_quantity: number | null
  customer_name: string | null
  payment_mode: string
  delivery_mode: string
  tricycle_number: string | null
  truck_plate: string | null
  sold_at: string
  created_at: string
  broker_id: string | null
  broker_name?: string | null
  sale_type: string
  status: string
  bank_name: string | null
  depositor_name: string | null
  rejection_reason: string | null
  goods_returned: boolean | null
  driver_name: string | null
  discount_status: string | null
}

type Broker = { broker_id: string; broker_name: string }

type SaleRecord = Omit<Sale, "tricycle_number" | "broker_name"> & {
  tricycle_id: string | null
}

type SupplyLine = { product: string; quantity: string }
type SaleLine = { product: string; quantity: string; price_per_bag: string }

const PAYMENT_MODES = ["Transfer", "POS", "Broker", "Load Out"]

function getCurrentMonthRange() {
  const from = dayjs().startOf("month").toISOString()
  const to = dayjs().endOf("month").toISOString()
  return { from, to }
}

export default function StoreOfficerDashboard() {
  const bp = useBreakpoint()
  const isMobile = bp === "mobile"
  const router = useRouter()

  const [officer, setOfficer] = useState<Officer | null>(null)
  const [pendingStops, setPendingStops] = useState<PendingStop[]>([])
  const [disputedStops, setDisputedStops] = useState<PendingStop[]>([])
  const [stopsFilter, setStopsFilter] = useState<{ store_name: string; pending: boolean } | null>(null)
  const [disputedFilter, setDisputedFilter] = useState<{ store_name: string; disputed: boolean } | null>(null)
  const { data: stopsFromHook, refetch: refetchStops } = useStops(stopsFilter ?? undefined)
  const { data: disputedFromHook, refetch: refetchDisputed } = useStops(disputedFilter ?? undefined)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingStops(stopsFromHook as PendingStop[])
    setLastUpdated(new Date())
  }, [stopsFromHook])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDisputedStops(disputedFromHook as PendingStop[])
  }, [disputedFromHook])
  const [stock, setStock] = useState<StockBalance[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [monthlyStats, setMonthlyStats] = useState({ revenue: 0, bagsSold: 0, bagsReceived: 0 })
  const [stockExpanded, setStockExpanded] = useState(true)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<"supply" | "sales" | "stock">("supply")
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  const [supplyPage, setSupplyPage] = useState(1)
  const [salesPage, setSalesPage] = useState(1)
  const PAGE_SIZE = 50
  const [confirmingStop, setConfirmingStop] = useState<PendingStop | null>(null)
  const [supplyLines, setSupplyLines] = useState<SupplyLine[]>([{ product: "", quantity: "" }])
  const [confirmError, setConfirmError] = useState("")
  const [confirmLoading, setConfirmLoading] = useState(false)
  const [allProducts, setAllProducts] = useState<string[]>([])
  const [showDiscrepancyPrompt, setShowDiscrepancyPrompt] = useState(false)
  const [discrepancyNote, setDiscrepancyNote] = useState("")

  const [disputingStop, setDisputingStop] = useState<PendingStop | null>(null)
  const [disputeReason, setDisputeReason] = useState("")
  const [disputeError, setDisputeError] = useState("")
  const [disputeLoading, setDisputeLoading] = useState(false)

  const [showSaleModal, setShowSaleModal] = useState(false)
  const [saleLines, setSaleLines] = useState<SaleLine[]>([{ product: "", quantity: "", price_per_bag: "" }])
  const [saleCustomer, setSaleCustomer] = useState<{ full_name: string } | null>(null)
  const [salePayment, setSalePayment] = useState("")
  const [saleBank, setSaleBank] = useState("")
  const [saleDepositor, setSaleDepositor] = useState("")
  const [saleError, setSaleError] = useState("")
  const [saleLoading, setSaleLoading] = useState(false)
  const [deliveryMode, setDeliveryMode] = useState<"self" | "tricycle" | "truck">("self")
  const [tricycles, setTricycles] = useState<{ tricycle_id: string; tricycle_number: string }[]>([])
  const [saleTricycleId, setSaleTricycleId] = useState("")
  const [tricycleSearch, setTricycleSearch] = useState("")
  const [tricycleDropOpen, setTricycleDropOpen] = useState(false)
  const [trucks, setTrucks] = useState<{ plate_number: string; kbnl_truck_no: string | null; truck_model: string | null }[]>([])
  const [saleTruckPlate, setSaleTruckPlate] = useState("")
  const [truckSearch, setTruckSearch] = useState("")
  const [truckDropOpen, setTruckDropOpen] = useState(false)
  const [brokers, setBrokers] = useState<Broker[]>([])
  const [saleBroker, setSaleBroker] = useState<Broker | null>(null)
  const [brokerSearch, setBrokerSearch] = useState("")
  const [brokerDropOpen, setBrokerDropOpen] = useState(false)
  const [saleType, setSaleType] = useState<"direct" | "truck_load_out" | "broker">("direct")
  const [drivers, setDrivers] = useState<{ driver_id: string; full_name: string }[]>([])
  const [saleDriver, setSaleDriver] = useState<{ driver_id: string; full_name: string } | null>(null)
  const [driverSearch, setDriverSearch] = useState("")
  const [driverDropOpen, setDriverDropOpen] = useState(false)
  const [saleDate, setSaleDate] = useState(dayjs().format("YYYY-MM-DD"))

  const [editingGroup, setEditingGroup] = useState<Sale | null>(null)
  const [editLines, setEditLines] = useState<{ product: string; quantity: string; price_per_bag: string }[]>([])
  const [editCustomer, setEditCustomer] = useState<{ full_name: string } | null>(null)
  const [editPayment, setEditPayment] = useState("")
  const [editBank, setEditBank] = useState("")
  const [editDepositor, setEditDepositor] = useState("")
  const [editDeliveryMode, setEditDeliveryMode] = useState<"self" | "tricycle" | "truck">("self")
  const [editTricycleId, setEditTricycleId] = useState("")
  const [editTricycleSearch, setEditTricycleSearch] = useState("")
  const [editTricycleDropOpen, setEditTricycleDropOpen] = useState(false)
  const [editTruckPlate, setEditTruckPlate] = useState("")
  const [editTruckSearch, setEditTruckSearch] = useState("")
  const [editTruckDropOpen, setEditTruckDropOpen] = useState(false)
  const [editDriver, setEditDriver] = useState<{ driver_id: string; full_name: string } | null>(null)
  const [editDriverSearch, setEditDriverSearch] = useState("")
  const [editDriverDropOpen, setEditDriverDropOpen] = useState(false)
  const [editError, setEditError] = useState("")
  const [editLoading, setEditLoading] = useState(false)

  const [updatedStockProducts, setUpdatedStockProducts] = useState<string[]>([])
  const [salesFilter, setSalesFilter] = useState("All")
  const [salesDateFilter, setSalesDateFilter] = useState("")
  const [salesSortByAdded, setSalesSortByAdded] = useState(true)
  const [stockBalances, setStockBalances] = useState<Map<string, number>>(new Map())
  const [dataError, setDataError] = useState("")

  const [showPictureModal, setShowPictureModal] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { init() }, [])

  async function init() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { router.push("/login"); return }

    const hasRole = await requireDashboardRole(session.user.id, Role.StoreOfficer)
    if (!hasRole) { router.push("/login"); return }

    const { data: profile } = await supabase
      .from("Profiles").select("full_name").eq("user_id", session.user.id).single()

    let storeName = ""

    if (profile) {
      const { data: officerData } = await supabase
        .from("store_officers")
        .select("officer_id, full_name, store_name, profile_picture_url")
        .eq("officer_id", session.user.id)
        .single()

      if (officerData) {
        setOfficer(officerData)
        storeName = officerData.store_name
      } else {
        setOfficer({ officer_id: session.user.id, full_name: profile.full_name, store_name: "" })
      }
    }

    const { data: productsData } = await supabase.rpc("get_products")
    if (productsData) setAllProducts(productsData.map((r: { value: string }) => r.value))
    if (storeName) setStopsFilter({ store_name: storeName, pending: true })
    if (storeName) setDisputedFilter({ store_name: storeName, disputed: true })

    const [fetchedStock, fetchedSales] = await Promise.all([
      fetchStock(storeName),
      fetchSales(storeName),
      fetchMonthlyStats(storeName),
      fetchTricycles(),
      fetchTrucks(),
      fetchBrokers(),
      fetchDrivers(),
    ])
    setLoading(false)

    if (storeName && fetchedStock && fetchedSales) {
      computeStockBalances(storeName, fetchedSales, fetchedStock)
    }
  }

  async function refreshStoreData(storeName: string) {
    setDataError("")
    const [freshStock, freshSales] = await Promise.all([
      fetchStock(storeName),
      fetchSales(storeName),
      fetchMonthlyStats(storeName),
    ])
    if (freshStock && freshSales) {
      await computeStockBalances(storeName, freshSales, freshStock)
    }
    return { freshStock, freshSales }
  }

  usePolling(async () => {
    if (!officer) return
    refetchStops()
    refetchDisputed()
    await refreshStoreData(officer.store_name)
    setLastUpdated(new Date())
  }, 120000, !!officer)

  async function fetchStock(storeName: string): Promise<StockBalance[] | null> {
    const { data, error } = await supabase
      .from("store_stock")
      .select("product, balance")
      .eq("store_name", storeName)
      .order("product", { ascending: true })
    if (error) {
      console.error("Failed to load store stock", error)
      setDataError("Live stock could not be loaded. The balances shown may be out of date.")
      return null
    }
    const stockData = data || []
    setStock(stockData)
    return stockData
  }

  async function fetchMonthlyStats(storeName: string) {
    const { from, to } = getCurrentMonthRange()

    const { data: monthSales, error: monthErr } = await supabase
      .from("store_sales")
      .select("total_quantity, total_amount")
      .eq("store_name", storeName)
      .eq("status", "Confirmed")
      .neq("sale_type", "truck_load_out")
      .gte("sold_at", from)
      .lte("sold_at", to)

    if (monthErr) {
      console.error("Failed to load monthly sales", monthErr)
      setDataError("Monthly totals could not be loaded. The figures shown may be out of date.")
      return
    }

    const revenue = (monthSales || []).reduce((sum, s) => sum + (s.total_amount || 0), 0)
    const bagsSold = (monthSales || []).reduce((sum, s) => sum + (s.total_quantity || 0), 0)

    const { data: confirmations, error: confErr } = await supabase
      .from("store_supply_confirmations")
      .select("confirmation_id")
      .eq("store_name", storeName)
      .gte("confirmed_at", from)
      .lte("confirmed_at", to)

    if (confErr) {
      console.error("Failed to load monthly supplies", confErr)
      setDataError("Monthly totals could not be loaded. The figures shown may be out of date.")
      return
    }

    const confIds = (confirmations || []).map(c => c.confirmation_id)
    let bagsReceived = 0
    if (confIds.length > 0) {
      const { data: lines, error: linesErr } = await supabase
        .from("store_supply_lines")
        .select("quantity")
        .in("confirmation_id", confIds)
      if (linesErr) {
        console.error("Failed to load monthly supply lines", linesErr)
        setDataError("Monthly totals could not be loaded. The figures shown may be out of date.")
        return
      }
      bagsReceived = (lines || []).reduce((sum, l) => sum + (l.quantity || 0), 0)
    }

    setMonthlyStats({ revenue, bagsSold, bagsReceived })
  }

  async function fetchSales(storeName: string): Promise<Sale[] | null> {
    // PostgREST returns at most 1000 rows per request. Page through the
    // history so a busy store's older sales are not silently dropped from the
    // list or from the balance trail.
    const PAGE = 1000
    const rows: SaleRecord[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("store_sales")
        .select("sale_id, items, total_amount, total_quantity, customer_name, payment_mode, delivery_mode, tricycle_id, truck_plate, sold_at, created_at, broker_id, status, bank_name, depositor_name, rejection_reason, goods_returned, sale_type, driver_name, discount_status")
        .eq("store_name", storeName)
        .order("sold_at", { ascending: false })
        .order("sale_id", { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        console.error("Failed to load store sales", error)
        setDataError("Live sales could not be loaded. The figures shown may be out of date.")
        return null
      }
      const page = (data || []) as SaleRecord[]
      rows.push(...page)
      if (page.length < PAGE) break
    }

    const tricycleIds = [...new Set(rows.map(s => s.tricycle_id).filter(Boolean))]
    const brokerIds = [...new Set(rows.map(s => s.broker_id).filter(Boolean))]

    const [{ data: tricycles }, { data: brokers }] = await Promise.all([
      tricycleIds.length ? supabase.from("tricycles").select("tricycle_id, tricycle_number").in("tricycle_id", tricycleIds) : Promise.resolve({ data: [] }),
      brokerIds.length ? supabase.from("Brokers").select("broker_id, broker_name").in("broker_id", brokerIds) : Promise.resolve({ data: [] }),
    ])

    const tricycleMap = Object.fromEntries((tricycles || []).map(t => [t.tricycle_id, t.tricycle_number]))
    const brokerMap = Object.fromEntries((brokers || []).map(b => [b.broker_id, b.broker_name]))

    const enriched: Sale[] = rows.map(s => ({
      ...s,
      tricycle_number: s.tricycle_id ? (tricycleMap[s.tricycle_id] ?? null) : null,
      broker_name: s.broker_id ? (brokerMap[s.broker_id] ?? null) : null,
    }))

    setSales(enriched)
    return enriched
  }

  async function fetchTricycles() {
    const { data } = await supabase
      .from("tricycles")
      .select("tricycle_id, tricycle_number")
      .order("tricycle_number", { ascending: true })
    setTricycles(data || [])
  }

  async function fetchTrucks() {
    const { data } = await supabase
      .from("Trucks")
      .select("plate_number, kbnl_truck_no, truck_model")
      .order("plate_number", { ascending: true })
    setTrucks(data || [])
  }

  async function fetchBrokers() {
    const { data } = await supabase
      .from("Brokers")
      .select("broker_id, broker_name")
      .order("broker_name", { ascending: true })
    setBrokers(data || [])
  }

  async function fetchDrivers() {
    const { data } = await supabase
      .from("Drivers")
      .select("driver_id, full_name")
      .eq("status", "Active")
      .order("full_name", { ascending: true })
    setDrivers(data || [])
  }

  async function computeStockBalances(storeName: string, salesData: Sale[], stockData: StockBalance[]) {
    const { data: supplyConfs, error: confError } = await supabase
      .from("store_supply_confirmations")
      .select("confirmation_id, store_name, confirmed_at")
      .eq("store_name", storeName)

    if (confError) {
      console.error("Failed to load supply history for balance trail", confError)
      setDataError("The stock balance trail could not be rebuilt. Refresh to try again.")
      return
    }

    const confIds = (supplyConfs || []).map(c => c.confirmation_id)
    let supplyLines: { confirmation_id: string; quantity: number }[] = []
    if (confIds.length > 0) {
      const { data: lines, error: linesError } = await supabase
        .from("store_supply_lines")
        .select("confirmation_id, quantity")
        .in("confirmation_id", confIds)
      if (linesError) {
        console.error("Failed to load supply lines for balance trail", linesError)
        setDataError("The stock balance trail could not be rebuilt. Refresh to try again.")
        return
      }
      supplyLines = lines || []
    }

    const { data: adjustments, error: adjError } = await supabase
      .from("store_stock_adjustments")
      .select("adjustment_id, delta, created_at")
      .eq("store_name", storeName)

    if (adjError) {
      console.error("Failed to load stock adjustments for balance trail", adjError)
      setDataError("The stock balance trail could not be rebuilt. Refresh to try again.")
      return
    }

    const linesByConf = new Map<string, number>()
    for (const line of supplyLines) {
      linesByConf.set(line.confirmation_id, (linesByConf.get(line.confirmation_id) || 0) + line.quantity)
    }

    const events: TransactionEvent[] = []

    for (const conf of supplyConfs || []) {
      const qty = linesByConf.get(conf.confirmation_id) || 0
      if (qty > 0) {
        events.push({
          id: conf.confirmation_id,
          kind: "supply",
          store_name: storeName,
          total_quantity: qty,
          timestamp: conf.confirmed_at,
        })
      }
    }

    for (const sale of salesData) {
      events.push({
        id: sale.sale_id,
        kind: "sale",
        store_name: storeName,
        total_quantity: sale.total_quantity || 0,
        // Entry time, not sold_at: this is when log_store_sale deducted the
        // bags, so it is the only order that matches the store_stock ledger.
        timestamp: sale.created_at,
        status: sale.status,
        goods_returned: sale.goods_returned,
      })
    }

    for (const adjustment of adjustments || []) {
      events.push({
        id: adjustment.adjustment_id,
        kind: "adjustment",
        store_name: storeName,
        total_quantity: adjustment.delta,
        timestamp: adjustment.created_at,
      })
    }

    const currentBalanceMap = new Map<string, number>()
    currentBalanceMap.set(storeName, stockData.reduce((sum, s) => sum + s.balance, 0))

    const balances = calculateStockBalances(events, currentBalanceMap)
    setStockBalances(balances)
  }

  function addSupplyLine() {
    setSupplyLines([...supplyLines, { product: "", quantity: "" }])
  }

  function removeSupplyLine(index: number) {
    if (supplyLines.length === 1) return
    setSupplyLines(supplyLines.filter((_, i) => i !== index))
  }

  function updateSupplyLine(index: number, field: "product" | "quantity", value: string) {
    setSupplyLines(supplyLines.map((l, i) => i === index ? { ...l, [field]: value } : l))
    setConfirmError("")
  }

  async function handleConfirmSupply() {
    if (!confirmingStop || !officer) return

    const totalInLines = supplyLines.reduce((sum, l) => sum + (parseInt(l.quantity) || 0), 0)
    if (supplyLines.some(l => !l.product)) return setConfirmError("Select a product for each line")
    if (supplyLines.some(l => !l.quantity || parseInt(l.quantity) <= 0)) return setConfirmError("Enter a valid quantity for each line")

    const products = supplyLines.map(l => l.product)
    if (new Set(products).size !== products.length) return setConfirmError("Duplicate products — merge them")

    const hasDiscrepancy = totalInLines !== confirmingStop.quantity_offloaded || showDiscrepancyPrompt
    if (hasDiscrepancy) {
      if (!showDiscrepancyPrompt) {
        setConfirmError("")
        setShowDiscrepancyPrompt(true)
        return
      }
      if (!discrepancyNote.trim()) {
        setConfirmError("Please provide a note explaining the quantity difference")
        return
      }
    }

    setConfirmLoading(true)
    setConfirmError("")

    const { error: confirmationError } = await apiMutate("trips", {
      action: "confirm_store_supply",
      data: {
        stop_id: confirmingStop.stop_id,
        lines: supplyLines.map(line => ({
          product: line.product,
          quantity: parseInt(line.quantity),
        })),
        discrepancy_note: hasDiscrepancy ? discrepancyNote.trim() : "",
      },
    })
    if (confirmationError) {
      if (/note explaining why the quantity differs/i.test(confirmationError)) {
        setShowDiscrepancyPrompt(true)
      }
      setConfirmError(confirmationError)
      setConfirmLoading(false)
      return
    }

    setConfirmLoading(false)
    setConfirmingStop(null)
    setSupplyLines([{ product: "", quantity: "" }])
    setConfirmError("")
    setShowDiscrepancyPrompt(false)
    setDiscrepancyNote("")
    await Promise.all([
      refetchStops(),
      fetchStock(officer.store_name),
      fetchMonthlyStats(officer.store_name),
    ])
    setUpdatedStockProducts(supplyLines.map(l => l.product))
    setTimeout(() => setUpdatedStockProducts([]), 3000)
  }

  async function handleDisputeSupply() {
    if (!disputingStop) return

    const reason = disputeReason.trim()
    if (reason.length < 5) return setDisputeError("Enter a reason of at least 5 characters")
    if (reason.length > 500) return setDisputeError("Keep the reason under 500 characters")

    setDisputeLoading(true)
    setDisputeError("")

    const { error } = await apiMutate("trips", {
      action: "dispute_store_supply",
      data: { stop_id: disputingStop.stop_id, reason },
    })

    if (error) {
      setDisputeError(error)
      setDisputeLoading(false)
      return
    }

    setDisputeLoading(false)
    setDisputingStop(null)
    setDisputeReason("")
    await Promise.all([refetchStops(), refetchDisputed()])
  }

  function openDisputeModal(stop: PendingStop) {
    setDisputingStop(stop)
    setDisputeReason("")
    setDisputeError("")
  }

  function closeDisputeModal() {
    if (disputeLoading) return
    setDisputingStop(null)
    setDisputeReason("")
    setDisputeError("")
  }

  function addSaleLine() {
    setSaleLines([...saleLines, { product: "", quantity: "", price_per_bag: "" }])
  }

  function removeSaleLine(index: number) {
    if (saleLines.length === 1) return
    setSaleLines(saleLines.filter((_, i) => i !== index))
  }

  function updateSaleLine(index: number, field: "product" | "quantity" | "price_per_bag", value: string) {
    setSaleLines(saleLines.map((l, i) => i === index ? { ...l, [field]: value } : l))
    setSaleError("")
  }

  async function handleLogSale() {
    if (!officer) return

    if (saleLines.some(l => !l.product)) return setSaleError("Select a product for each line")
    if (saleLines.some(l => !l.quantity || parseInt(l.quantity) <= 0)) return setSaleError("Enter a valid quantity for each line")

    const saleProducts = saleLines.map(l => l.product)
    if (new Set(saleProducts).size !== saleProducts.length) return setSaleError("Duplicate products — merge them")

    if (!saleDate) return setSaleError("Select a sale date")

    if (saleType === "truck_load_out") {
      if (!saleTruckPlate) return setSaleError("Select the truck being loaded")
      if (!saleDriver) return setSaleError("Select the driver")
    } else if (saleType === "broker") {
      if (!saleBroker) return setSaleError("Select a broker")
      if (!salePayment) return setSaleError("Select a payment mode")
      if (salePayment === "Transfer") {
        if (!saleBank) return setSaleError("Select a bank for Transfer payments")
        if (!saleDepositor?.trim()) return setSaleError("Enter depositor name for Transfer payments")
      }
      if (deliveryMode === "tricycle" && !saleTricycleId) return setSaleError("Select a tricycle")
      if (deliveryMode === "truck" && !saleTruckPlate) return setSaleError("Select a truck")
    } else {
      if (!salePayment) return setSaleError("Select a payment mode")
      if (salePayment === "Transfer") {
        if (!saleBank) return setSaleError("Select a bank for Transfer payments")
        if (!saleDepositor?.trim()) return setSaleError("Enter depositor name for Transfer payments")
      }
      if (deliveryMode === "tricycle" && !saleTricycleId) return setSaleError("Select a tricycle")
      if (deliveryMode === "truck" && !saleTruckPlate) return setSaleError("Select a truck")
      if (saleLines.some(l => !l.price_per_bag)) return setSaleError("Enter a price per bag for each line")
      if (saleLines.some(l => parseAmount(l.price_per_bag) <= 0)) return setSaleError("Enter valid prices")
    }

    // Only reject a product this store does not carry. The balance itself is
    // checked by the database inside the same transaction that records the
    // sale -- this list is a snapshot that refreshes every two minutes, so
    // trusting it here would refuse sales the database would happily accept.
    const unknownProduct = saleLines.find(line => !stock.some(s => s.product === line.product))
    if (unknownProduct) {
      return setSaleError(`${unknownProduct.product} is not stocked at this store`)
    }

    setSaleLoading(true)

    try {
      const items = saleLines.map(line => ({
        product: line.product,
        quantity: parseInt(line.quantity),
        price_per_bag: saleType === "broker" ? null : saleType === "truck_load_out" ? 0 : parseAmount(line.price_per_bag),
        company_price: null as number | null,
        price_reason: null as string | null,
      }))

      // One atomic call. The sale row and every stock deduction are committed
      // together by the database, so a sale can never exist without its stock
      // having moved, and a multi-line sale is all-or-nothing.
      const { data: saleData, error: saleErr } = await apiMutate("finance", {
        action: "rpc",
        function: "log_store_sale",
        params: {
          p_sale: {
            officer_id: officer.officer_id,
            store_name: officer.store_name,
            items,
            customer_name: saleType === "truck_load_out" ? null : saleCustomer?.full_name.trim() || null,
            payment_mode: saleType === "truck_load_out" ? "Load Out" : salePayment,
            delivery_mode: saleType === "truck_load_out" ? "truck" : deliveryMode,
            tricycle_id: deliveryMode === "tricycle" && saleType !== "truck_load_out" ? saleTricycleId : null,
            truck_plate: (saleType === "truck_load_out" || deliveryMode === "truck") ? saleTruckPlate : null,
            broker_id: saleType === "broker" ? saleBroker?.broker_id : null,
            status: saleType === "broker" ? "Pending" : "Confirmed",
            sale_type: saleType === "truck_load_out" ? "truck_load_out" : saleType === "broker" ? "broker" : "direct",
            sold_at: saleDateWithTime(saleDate),
            bank_name: salePayment === "Transfer" && saleType !== "truck_load_out" ? saleBank : null,
            depositor_name: salePayment === "Transfer" && saleType !== "truck_load_out" ? saleDepositor.trim() : null,
            driver_name: saleType === "truck_load_out" ? saleDriver?.full_name ?? null : null,
          },
        },
      })
      if (saleErr) {
        setSaleError(saleErr)
        setSaleLoading(false)
        return
      }

      const saleResult = saleData as {
        success?: boolean
        error?: string
        product?: string
        available?: number
        required?: number
      } | null
      if (saleResult && saleResult.success === false) {
        setSaleError(
          saleResult.error === "insufficient_stock"
            ? `Insufficient ${saleResult.product} stock — ${saleResult.available} available, ${saleResult.required} required. Nothing was saved.`
            : "Could not log sale. Nothing was saved.",
        )
        setSaleLoading(false)
        return
      }

      setSaleLoading(false)
      setShowSaleModal(false)
      setSaleLines([{ product: "", quantity: "", price_per_bag: "" }])
      setSaleCustomer(null)
      setSalePayment("")
      setSaleBank("")
      setSaleDepositor("")
      setSaleError("")
      setDeliveryMode("self")
      setSaleTricycleId("")
      setTricycleSearch("")
      setSaleTruckPlate("")
      setTruckSearch("")
      setSaleType("direct")
      setSaleBroker(null)
      setBrokerSearch("")
      setSaleDriver(null)
      setDriverSearch("")
      setSaleDate(new Date().toISOString().split("T")[0])

      const [freshSales, freshStock] = await Promise.all([
        fetchSales(officer.store_name),
        fetchStock(officer.store_name),
        fetchMonthlyStats(officer.store_name),
      ])
      if (freshSales && freshStock) {
        computeStockBalances(officer.store_name, freshSales, freshStock)
      }
    } catch {
      setSaleError("An error occurred")
      setSaleLoading(false)
    }
  }

  function openEditModal(sale: Sale) {
    const lines = (sale.items || []).map(item => ({
      product: item.product,
      quantity: String(item.quantity),
      price_per_bag: item.price_per_bag != null ? formatAmount(String(item.price_per_bag)) : "",
    }))
    const tricycleMatch = tricycles.find(t => t.tricycle_number === sale.tricycle_number)
    setEditingGroup(sale)
    setEditLines(lines.length > 0 ? lines : [{ product: "", quantity: "", price_per_bag: "" }])
    setEditCustomer(sale.customer_name ? { full_name: sale.customer_name } : null)
    setEditPayment(sale.payment_mode === "Load Out" ? "" : sale.payment_mode)
    setEditBank(sale.bank_name || "")
    setEditDepositor(sale.depositor_name || "")
    setEditDeliveryMode(sale.delivery_mode === "tricycle" || sale.delivery_mode === "truck" ? sale.delivery_mode : "self")
    setEditTricycleId(tricycleMatch?.tricycle_id || "")
    setEditTricycleSearch(sale.tricycle_number || "")
    setEditTruckPlate(sale.truck_plate || "")
    setEditTruckSearch(sale.truck_plate || "")
    setEditDriver(sale.driver_name ? { driver_id: "", full_name: sale.driver_name } : null)
    setEditDriverSearch(sale.driver_name || "")
    setEditError("")
  }

  function closeEditModal() {
    setEditingGroup(null)
    setEditLines([])
    setEditCustomer(null)
    setEditPayment("")
    setEditBank("")
    setEditDepositor("")
    setEditDeliveryMode("self")
    setEditTricycleId("")
    setEditTricycleSearch("")
    setEditTricycleDropOpen(false)
    setEditTruckPlate("")
    setEditTruckSearch("")
    setEditTruckDropOpen(false)
    setEditDriver(null)
    setEditDriverSearch("")
    setEditDriverDropOpen(false)
    setEditError("")
    setEditLoading(false)
  }

  function updateEditLine(index: number, field: "product" | "quantity" | "price_per_bag", value: string) {
    setEditLines(editLines.map((l, i) => i === index ? { ...l, [field]: value } : l))
    setEditError("")
  }

  async function handleEditSubmit() {
    if (!editingGroup || !officer) return
    const saleType = editingGroup.sale_type

    if (editLines.some(l => !l.product)) return setEditError("Select a product for each line")
    if (editLines.some(l => !l.quantity || parseInt(l.quantity) <= 0)) return setEditError("Enter a valid quantity for each line")

    const editProducts = editLines.map(l => l.product)
    if (new Set(editProducts).size !== editProducts.length) return setEditError("Duplicate products — merge them")

    if (saleType === "truck_load_out") {
      if (!editTruckPlate) return setEditError("Select the truck being loaded")
      if (!editDriver) return setEditError("Select the driver")
    } else if (saleType === "broker") {
      if (!editPayment) return setEditError("Select a payment mode")
      if (editPayment === "Transfer") {
        if (!editBank) return setEditError("Select a bank for Transfer payments")
        if (!editDepositor?.trim()) return setEditError("Enter depositor name for Transfer payments")
      }
      if (editDeliveryMode === "tricycle" && !editTricycleId) return setEditError("Select a tricycle")
      if (editDeliveryMode === "truck" && !editTruckPlate) return setEditError("Select a truck")
    } else {
      if (!editPayment) return setEditError("Select a payment mode")
      if (editPayment === "Transfer") {
        if (!editBank) return setEditError("Select a bank for Transfer payments")
        if (!editDepositor?.trim()) return setEditError("Enter depositor name for Transfer payments")
      }
      if (editDeliveryMode === "tricycle" && !editTricycleId) return setEditError("Select a tricycle")
      if (editDeliveryMode === "truck" && !editTruckPlate) return setEditError("Select a truck")
      if (editLines.some(l => !l.price_per_bag)) return setEditError("Enter a price per bag for each line")
      if (editLines.some(l => parseAmount(l.price_per_bag) <= 0)) return setEditError("Enter valid prices")
    }

    const newItems = editLines.map(line => ({
      product: line.product,
      quantity: parseInt(line.quantity),
      price_per_bag: saleType === "broker" ? null : saleType === "truck_load_out" ? 0 : parseAmount(line.price_per_bag),
      company_price: null as number | null,
      price_reason: null as string | null,
    }))

    // The stock delta is worked out by the database from the sale as it is
    // stored, so there is nothing to compute here.
    setEditLoading(true)
    setEditError("")

    try {
      // The sale row and the stock movement it implies are updated together by
      // the database. The stock delta is recomputed server side from the sale
      // as it is stored, so it cannot drift from what was actually sold, and a
      // deduction cannot be clobbered by a stale balance read here.
      const { data: updateData, error } = await apiMutate("finance", {
        action: "rpc",
        function: "update_store_sale",
        params: {
          p_sale_id: editingGroup.sale_id,
          p_sale: {
            items: newItems,
            customer_name: saleType === "truck_load_out" ? null : (editCustomer?.full_name || "").trim() || null,
            payment_mode: saleType === "truck_load_out" ? "Load Out" : editPayment,
            delivery_mode: saleType === "truck_load_out" ? "truck" : editDeliveryMode,
            tricycle_id: editDeliveryMode === "tricycle" && saleType !== "truck_load_out" ? editTricycleId : null,
            truck_plate: (saleType === "truck_load_out" || editDeliveryMode === "truck") ? editTruckPlate : null,
            bank_name: editPayment === "Transfer" && saleType !== "truck_load_out" ? editBank : null,
            depositor_name: editPayment === "Transfer" && saleType !== "truck_load_out" ? editDepositor.trim() : null,
            driver_name: saleType === "truck_load_out" ? editDriver?.full_name ?? null : null,
            sold_at: editingGroup.sold_at,
            status: saleType === "broker" ? "Pending" : "Confirmed",
            rejection_reason: null,
          },
        },
      })
      if (error) {
        console.error("[Resubmit] server error:", error)
        setEditLoading(false)
        return setEditError(error || "Failed to update sale. Nothing was changed — please retry.")
      }
      const updateResult = updateData as {
        success?: boolean
        error?: string
        product?: string
        available?: number
        required?: number
      } | null
      if (updateResult && updateResult.success === false) {
        setEditLoading(false)
        return setEditError(
          updateResult.error === "insufficient_stock"
            ? `Insufficient ${updateResult.product} — only ${updateResult.available} bags available, ${updateResult.required} needed. Nothing was changed.`
            : "Could not update sale. Nothing was changed.",
        )
      }
    } catch {
      setEditLoading(false)
      return setEditError("An error occurred")
    }

    setEditLoading(false)
    closeEditModal()

    const [freshSales, freshStock] = await Promise.all([
      fetchSales(officer.store_name),
      fetchStock(officer.store_name),
      fetchMonthlyStats(officer.store_name),
    ])
    if (freshSales && freshStock) {
      computeStockBalances(officer.store_name, freshSales, freshStock)
    }
  }

  const filteredSales = sales.filter(s => {
    if (salesFilter !== "All" && s.payment_mode !== salesFilter) return false
    if (salesDateFilter) {
      const saleDate = s.sold_at.split("T")[0]
      if (saleDate !== salesDateFilter) return false
    }
    return true
  })
  .sort((a, b) => {
    if (salesSortByAdded) {
      return (b.created_at || b.sold_at).localeCompare(a.created_at || a.sold_at)
    } else {
      return b.sold_at.split("T")[0].localeCompare(a.sold_at.split("T")[0])
    }
  })
  const paymentFilters = PAYMENT_MODES.filter(mode => sales.some(sale => sale.payment_mode === mode))

  const getStatusColor = (status: string) => {
    switch(status) {
      case "Pending": return "#f5a623"
      case "Confirmed": return "#10b981"
      case "Rejected": return "#ef4444"
      default: return "#64748b"
    }
  }

  if (loading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", fontFamily: "'Inter', sans-serif" }}>
      <div style={{ width: 40, height: 40, borderRadius: "50%", border: "3px solid #e2e8f0", borderTopColor: "#0070f3", animation: "spin 1s linear infinite" }} />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulseGlow { 0%, 100% { box-shadow: 0 0 5px rgba(16, 185, 129, 0.3); border-color: #6ee7b7; } 50% { box-shadow: 0 0 20px rgba(16, 185, 129, 0.6); border-color: #34d399; } }`}</style>
    </div>
  )

  return (
    <div style={{ minHeight: "100vh", background: "#f8fafc", fontFamily: "'Inter', sans-serif" }}>

      {/* Profile Banner */}
      <div style={{ background: "white", borderBottom: "1px solid #e2e8f0", padding: isMobile ? "16px" : "24px 32px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", display: "flex", alignItems: "center", gap: isMobile ? 12 : 16, justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 12 : 16, flex: 1 }}>
            <div
              onClick={() => setShowPictureModal(true)}
              style={{
                width: isMobile ? 48 : 56,
                height: isMobile ? 48 : 56,
                borderRadius: "50%",
                background: officer?.profile_picture_url ? "transparent" : "#f0f7ff",
                border: "2px solid #bfdbfe",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                cursor: "pointer",
                position: "relative",
                overflow: "hidden",
                transition: "all 0.2s",
              }}
            >
              {officer?.profile_picture_url ? (
                <Image
                  src={officer.profile_picture_url}
                  alt={officer.full_name}
                  width={48}
                  height={48}
                  unoptimized
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              ) : (
                <span style={{ fontSize: isMobile ? 20 : 24, fontWeight: 700, color: "#0070f3" }}>
                  {officer?.full_name.charAt(0).toUpperCase()}
                </span>
              )}
              <div
                style={{
                  position: "absolute", inset: 0, background: "rgba(0, 0, 0, 0.4)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  opacity: 0, transition: "opacity 0.2s",
                }}
              >
                <Icon icon="mdi:camera" width={20} height={20} color="white" />
              </div>
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: isMobile ? FONT_SIZE.lg : FONT_SIZE.xl, fontWeight: 700, color: "#0070f3" }}>
                {officer?.full_name}
              </h1>
              <RoleSwitcher currentRole={Role.StoreOfficer} style={{ margin: "2px 0 0", fontSize: FONT_SIZE.sm, color: "#64748b" }} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={() => setShowReportModal(true)}
              style={{ padding: "8px 14px", background: "#fff8e1", color: "#f5a623", border: "1.5px solid #f8ad5c", borderRadius: 8, cursor: "pointer", fontSize: FONT_SIZE.sm, minHeight: 40, fontWeight: 600, display: "flex", alignItems: "center", gap: 6, transition: "all 0.2s", whiteSpace: "nowrap" }}
            >
              <Icon icon="mdi:alert-circle-outline" width={16} />
              {!isMobile && "Report"}
            </button>
            <button
              onClick={async () => { await supabase.auth.signOut(); router.push("/login") }}
              style={{ padding: "8px 16px", background: "rgba(239, 68, 68, 0.05)", color: "#ef4444", border: "1.5px solid #fecaca", borderRadius: 6, cursor: "pointer", fontSize: FONT_SIZE.sm, fontWeight: 600, transition: "all 0.2s", minHeight: 40, whiteSpace: "nowrap" }}
            >
              Logout
            </button>
          </div>
        </div>
      </div>

      <div style={{ padding: isMobile ? "16px" : "32px", maxWidth: 1200, margin: "0 auto" }}>

        {dataError && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#fffbeb", border: "1px solid #f5a623", borderRadius: 10, padding: "12px 14px", marginBottom: 20 }}>
            <Icon icon="mdi:alert-circle-outline" width={20} color="#b45309" />
            <span style={{ flex: 1, fontSize: FONT_SIZE.sm, color: "#92400e" }}>{dataError}</span>
            <button
              onClick={() => { setDataError(""); init() }}
              style={{ padding: "6px 12px", background: "white", color: "#b45309", border: "1px solid #f5a623", borderRadius: 6, cursor: "pointer", fontSize: FONT_SIZE.sm, fontWeight: 600, minHeight: 34 }}
            >
              Retry
            </button>
          </div>
        )}

        {/* Monthly Stats */}
        <div style={{ marginBottom: 24 }}>
          <FeaturedCard
            card={{ key: "revenue", icon: "mdi:cash-multiple", label: "Revenue (This Month)", value: monthlyStats.revenue, color: "#0070f3", isCurrency: true }}
            isMobile={isMobile}
          />

          <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: isMobile ? 10 : 12,
          }}>
            <StatCardComponent
              card={{ key: "bagsSold", icon: "mdi:package-variant", label: "Bags Sold (This Month)", value: monthlyStats.bagsSold, color: "#0070f3" }}
              isMobile={isMobile}
            />
            <StatCardComponent
              card={{ key: "bagsReceived", icon: "mdi:truck-delivery", label: "Bags Received (This Month)", value: monthlyStats.bagsReceived, color: "#0070f3" }}
              isMobile={isMobile}
            />
          </div>
        </div>

        {/* Stock Summary */}
        <div style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: isMobile ? 16 : 24, marginBottom: 24, boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
          <div
            onClick={() => setStockExpanded(prev => !prev)}
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: stockExpanded ? 16 : 0, cursor: "pointer", userSelect: "none" }}
          >
            <div>
              {officer?.store_name && (
                <p style={{ margin: "0 0 2px", fontSize: FONT_SIZE.xs, fontWeight: 600, color: "#0070f3", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  {officer.store_name}
                </p>
              )}
              <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>Stock Balance</p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>
                Total: <span style={{ color: "#0070f3" }}>{stock.reduce((sum, s) => sum + s.balance, 0).toLocaleString()}</span> <span style={{ fontSize: FONT_SIZE.sm, fontWeight: 500, color: "#64748b" }}>bags</span>
              </p>
              <Icon icon={stockExpanded ? "mdi:chevron-up" : "mdi:chevron-down"} width={20} color="#64748b" />
            </div>
          </div>
          {stockExpanded && (
            stock.length === 0
              ? <p style={{ color: "#64748b", fontSize: FONT_SIZE.base, margin: 0 }}>No stock recorded yet.</p>
              : (
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
                  {stock.map(s => {
                    const isUpdated = updatedStockProducts.includes(s.product)
                    return (
                    <div key={s.product} style={{
                      background: "#f0f7ff",
                      border: `1.5px solid ${isUpdated ? "#6ee7b7" : "#bfdbfe"}`,
                      borderRadius: 8,
                      padding: "12px 14px",
                      animation: isUpdated ? "pulseGlow 0.6s ease 3" : undefined,
                      transition: "box-shadow 0.3s, border-color 0.3s",
                    }}>
                      <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#64748b" }}>{s.product}</p>
                      <p style={{ margin: "6px 0 0", fontWeight: 700, fontSize: FONT_SIZE["2xl"], color: s.balance === 0 ? "#ef4444" : s.balance < 50 ? "#f5a623" : "#0070f3" }}>
                        {s.balance}<span style={{ fontSize: FONT_SIZE.xs, fontWeight: 500, color: "#64748b", marginLeft: 4 }}>bags</span>
                      </p>
                    </div>
                    )
                  })}
                </div>
              )
          )}
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", gap: 8, marginBottom: 24, flexWrap: "wrap" }}>
          {(["supply", "sales", "stock"] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              style={{
                padding: "8px 16px",
                borderRadius: 6,
                fontSize: FONT_SIZE.sm,
                cursor: "pointer",
                border: `1.5px solid ${tab === t ? "" : "#e2e8f0"}`,
                background: tab === t ? "#171717" : "white",
                color: tab === t ? "white" : "#64748b",
                fontWeight: tab === t ? 600 : 500,
                transition: "all 0.2s",
                position: "relative",
                minHeight: 40,
              }}
            >
              {t === "supply" ? "Supplies" : t === "sales" ? "Sales" : "Stock"}
              {t === "supply" && pendingStops.length > 0 && (
                <span style={{
                  position: "absolute", top: -8, right: -8,
                  background: "#ef4444", color: "white", borderRadius: "50%",
                  width: 20, height: 20, fontSize: FONT_SIZE.xs, fontWeight: 700,
                  display: "flex", alignItems: "center", justifyContent: "center"
                }}>
                  {pendingStops.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Load-out notice (shown once per device) */}
        <StoreOfficerLoadOutNotice userId={officer?.officer_id || ""} />

        {/* Supply Tab */}
        {tab === "supply" && (
          <div>
            <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "center", gap: 12, marginBottom: 16 }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>Pending Supplies ({pendingStops.length})</p>
              <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>
                {lastUpdated && `Updated: ${formatTime(lastUpdated)}`}
                <button onClick={refetchStops} style={{ padding: "6px 12px", fontSize: FONT_SIZE.xs, cursor: "pointer", borderRadius: 6, border: "1px solid #e2e8f0", background: "white", color: "#64748b", transition: "all 0.2s" }}>
                  Refresh
                </button>
              </div>
            </div>

            {pendingStops.length === 0 && <p style={{ color: "#64748b", fontSize: FONT_SIZE.base }}>No pending supplies.</p>}

            {pendingStops.length > PAGE_SIZE && (
              <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 16 }}>
                <button disabled={supplyPage <= 1} onClick={() => setSupplyPage(p => Math.max(1, p - 1))} style={{ padding: "6px 14px", background: supplyPage <= 1 ? "#f0f0f0" : "white", border: "1px solid #e2e8f0", borderRadius: 8, cursor: supplyPage <= 1 ? "not-allowed" : "pointer", fontSize: FONT_SIZE.xs, color: supplyPage <= 1 ? "#ccc" : "#64748b" }}>
                  ← Previous
                </button>
                <span style={{ display: "flex", alignItems: "center", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Page {supplyPage} of {Math.ceil(pendingStops.length / PAGE_SIZE)}</span>
                <button disabled={supplyPage >= Math.ceil(pendingStops.length / PAGE_SIZE)} onClick={() => setSupplyPage(p => p + 1)} style={{ padding: "6px 14px", background: supplyPage >= Math.ceil(pendingStops.length / PAGE_SIZE) ? "#f0f0f0" : "white", border: "1px solid #e2e8f0", borderRadius: 8, cursor: supplyPage >= Math.ceil(pendingStops.length / PAGE_SIZE) ? "not-allowed" : "pointer", fontSize: FONT_SIZE.xs, color: supplyPage >= Math.ceil(pendingStops.length / PAGE_SIZE) ? "#ccc" : "#64748b" }}>
                  Next →
                </button>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {pendingStops.slice(0, supplyPage * PAGE_SIZE).map(stop => (
                <div key={stop.stop_id} style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                    <div>
                      <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>{stop.plate_number}</p>
                      <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#64748b" }}>{stop.driver_name}</p>
                      <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>{formatDateTime(stop.stop_time)}</p>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <p style={{ margin: "0 0 4px 0", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Bags delivered</p>
                      <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE["2xl"], color: "#0070f3" }}>{stop.quantity_offloaded}</p>
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <button
                      onClick={() => { setConfirmingStop(stop); setSupplyLines([{ product: "", quantity: "" }]); setConfirmError(""); setShowDiscrepancyPrompt(false); setDiscrepancyNote("") }}
                      style={{ width: "100%", padding: "10px 14px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}
                    >
                      Confirm Supply
                    </button>
                    <button
                      onClick={() => openDisputeModal(stop)}
                      style={{ width: "100%", padding: "10px 14px", background: "white", color: "#dc2626", border: "1.5px solid #fca5a5", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                    >
                      <Icon icon="mdi:alert-circle-outline" width={16} />
                      Dispute
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 28 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>Disputed Supplies ({disputedStops.length})</p>
                  <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.xs, color: "#64748b" }}>ATC has been notified and will reassign these stops.</p>
                </div>
              </div>

              {disputedStops.length === 0 && <p style={{ color: "#64748b", fontSize: FONT_SIZE.base }}>No disputed supplies.</p>}

              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {disputedStops.map(stop => (
                  <div key={stop.stop_id} style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 12, padding: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12, gap: 12 }}>
                      <div>
                        <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>{stop.plate_number}</p>
                        <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#64748b" }}>{stop.driver_name}</p>
                        <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>{formatDateTime(stop.stop_time)}</p>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <p style={{ margin: "0 0 4px 0", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Bags delivered</p>
                        <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE["2xl"], color: "#dc2626" }}>{stop.quantity_offloaded}</p>
                      </div>
                    </div>

                    {stop.disputed_by_name && (
                      <p style={{ margin: "0 0 6px", fontSize: FONT_SIZE.xs, color: "#b91c1c" }}>
                        <strong>Disputed by:</strong> {stop.disputed_by_name}
                      </p>
                    )}
                    <p style={{ margin: "0 0 10px", fontSize: FONT_SIZE.sm, color: "#7f1d1d" }}>{stop.dispute_reason}</p>

                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 10px", borderRadius: 16, background: "#fee2e2", color: "#b91c1c", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>
                      <Icon icon="mdi:clock-outline" width={14} />
                      Waiting for ATC to resolve
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sales Tab */}
        {tab === "sales" && (
          <div>
            <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "center", gap: 12, marginBottom: 16 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  onClick={() => setSalesSortByAdded(!salesSortByAdded)}
                  style={{
                    padding: "8px 12px", borderRadius: 8, fontSize: FONT_SIZE.xs, cursor: "pointer",
                    border: `1.5px solid #e2e8f0`, background: "white", color: "#64748b",
                    fontWeight: 500, minHeight: 40, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 4,
                  }}
                >
                  <Icon icon={salesSortByAdded ? "mdi:clock-outline" : "mdi:calendar"} width={14} />
                  {salesSortByAdded ? "By date added" : "By sale date"}
                </button>
                <input
                  type="date"
                  value={salesDateFilter}
                  onChange={e => setSalesDateFilter(e.target.value)}
                  style={{ padding: "8px 12px", borderRadius: 8, border: `1.5px solid ${salesDateFilter ? "#0070f3" : "#e2e8f0"}`, fontSize: FONT_SIZE.sm, minHeight: 40, outline: "none", cursor: "pointer", background: salesDateFilter ? "rgba(0, 112, 243, 0.05)" : "white", color: "#0f172a" }}
                />
                {salesDateFilter && (
                  <button onClick={() => setSalesDateFilter("")} style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: FONT_SIZE.sm, padding: "4px 8px", fontWeight: 600 }}>
                    ✕ Clear
                  </button>
                )}
                {["All", ...paymentFilters].map(f => (
                  <button
                    key={f}
                    onClick={() => setSalesFilter(f)}
                    style={{
                      padding: "8px 14px", borderRadius: 20, fontSize: FONT_SIZE.sm, cursor: "pointer",
                      border: `1.5px solid ${salesFilter === f ? "#0070f3" : "#e2e8f0"}`,
                      background: salesFilter === f ? "rgba(0, 112, 243, 0.1)" : "white",
                      color: salesFilter === f ? "#0070f3" : "#64748b",
                      fontWeight: salesFilter === f ? 600 : 500, minHeight: 40,
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <button
                onClick={() => { setShowSaleModal(true); setSaleError(""); setSaleType("direct"); setSaleBroker(null) }}
                style={{ padding: "8px 16px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 40, whiteSpace: "nowrap" }}
              >
                + Log Sale
              </button>
            </div>

            {filteredSales.length === 0 && <p style={{ color: "#64748b", fontSize: FONT_SIZE.base }}>No sales logged yet.</p>}

            {filteredSales.length > PAGE_SIZE && (
              <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 16 }}>
                <button disabled={salesPage <= 1} onClick={() => setSalesPage(p => Math.max(1, p - 1))} style={{ padding: "6px 14px", background: salesPage <= 1 ? "#f0f0f0" : "white", border: "1px solid #e2e8f0", borderRadius: 8, cursor: salesPage <= 1 ? "not-allowed" : "pointer", fontSize: FONT_SIZE.xs, color: salesPage <= 1 ? "#ccc" : "#64748b" }}>
                  ← Previous
                </button>
                <span style={{ display: "flex", alignItems: "center", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Page {salesPage} of {Math.ceil(filteredSales.length / PAGE_SIZE)}</span>
                <button disabled={salesPage >= Math.ceil(filteredSales.length / PAGE_SIZE)} onClick={() => setSalesPage(p => p + 1)} style={{ padding: "6px 14px", background: salesPage >= Math.ceil(filteredSales.length / PAGE_SIZE) ? "#f0f0f0" : "white", border: "1px solid #e2e8f0", borderRadius: 8, cursor: salesPage >= Math.ceil(filteredSales.length / PAGE_SIZE) ? "not-allowed" : "pointer", fontSize: FONT_SIZE.xs, color: salesPage >= Math.ceil(filteredSales.length / PAGE_SIZE) ? "#ccc" : "#64748b" }}>
                  Next →
                </button>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {filteredSales.slice(0, salesPage * PAGE_SIZE).map(sale => {
                const totalAmount = sale.total_amount ?? 0
                const isLoadOut = sale.sale_type === "truck_load_out"
                const hasBrokerPricing = (sale.items || []).some(item => item.price_per_bag === null)

                return (
                <div key={sale.sale_id} style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                    <div style={{ flex: 1 }}>
                      <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>
                        {(sale.items || []).length === 1 ? sale.items[0].product : `${(sale.items || []).length} products`}
                      </p>
                      {sale.customer_name && <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#64748b" }}>{sale.customer_name}</p>}
                      {sale.broker_name && <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>Broker: {sale.broker_name}</p>}
                      <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>{formatDateTime(sale.sold_at)}</p>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      {isLoadOut ? (
                        <>
                          <span style={{ fontSize: FONT_SIZE.xs, padding: "3px 8px", borderRadius: 6, background: "#fff7ed", color: "#ea580c", fontWeight: 600, display: "inline-block" }}>Truck Load Out</span>
                          <p style={{ margin: "4px 0 0", fontSize: FONT_SIZE.sm, color: "#94a3b8" }}>Dispatch record</p>
                        </>
                      ) : !hasBrokerPricing ? (
                        <>
                          <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#16a34a" }}>₦{totalAmount.toLocaleString()}</p>
                          <span style={{ fontSize: FONT_SIZE.xs, padding: "3px 8px", borderRadius: 6, background: "#f0f7ff", color: "#0070f3", fontWeight: 600, display: "inline-block", marginTop: 4 }}>{sale.payment_mode}</span>
                        </>
                      ) : (
                        <>
                          <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#94a3b8", fontStyle: "italic" }}>Provided by broker</p>
                          <span style={{ fontSize: FONT_SIZE.xs, padding: "3px 8px", borderRadius: 6, background: "#f0f7ff", color: "#0070f3", fontWeight: 600, display: "inline-block", marginTop: 4 }}>{sale.payment_mode}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {sale.broker_id && (
                    <div style={{ background: "#f8fafc", borderRadius: 8, padding: "10px 12px", marginBottom: 10, border: "1px solid #e2e8f0" }}>
                      <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Status</p>
                      <span style={{
                        fontSize: FONT_SIZE.xs, padding: "4px 10px", borderRadius: 6,
                        background: sale.status === "Pending" ? "#fffbeb" : sale.status === "Confirmed" ? "#ecfdf5" : "#fef2f2",
                        color: getStatusColor(sale.status), fontWeight: 600, display: "inline-block", marginTop: 4,
                      }}>
                        {sale.status}
                      </span>
                      {sale.status === "Rejected" && sale.rejection_reason && (
                        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 8, padding: 10, background: "#fef2f2", borderRadius: 8, border: "1px solid #fecaca" }}>
                          <div style={{ background: "#ef4444", color: "white", padding: 3, borderRadius: "50%", flexShrink: 0, marginTop: 1 }}>
                            <Icon icon="mdi:close" width={12} height={12} />
                          </div>
                          <div>
                            <p style={{ margin: "0 0 4px 0", color: "#ef4444", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>Rejected by broker</p>
                            <div style={{ padding: "8px 10px", background: "white", borderRadius: 6, border: "1px solid #fecaca", color: "#7f1d1d", fontSize: FONT_SIZE.xs, fontStyle: "italic" }}>
                              &ldquo;{sale.rejection_reason}&rdquo;
                            </div>
                            {sale.goods_returned === false && (
                              <p style={{ margin: "6px 0 0", color: "#b45309", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>
                                Bags did not return — stock stayed deducted.
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(() => {
                    const deliveryModeConfig: Record<string, { label: string; icon: string; bg: string; border: string; color: string }> = {
                      self: { label: "Self", icon: "mdi:account", bg: "#f0fdf4", border: "#bbf7d0", color: "#16a34a" },
                      tricycle: { label: sale.tricycle_number || "Tricycle", icon: "mdi:rickshaw", bg: "#eff6ff", border: "#bfdbfe", color: "#0070f3" },
                      truck: { label: sale.truck_plate || "Truck", icon: "mdi:truck", bg: "#fefce8", border: "#fde68a", color: "#ca8a04" },
                    }
                    const cfg = deliveryModeConfig[sale.delivery_mode]
                    if (!cfg) return null
                    return (
                      <div style={{ background: cfg.bg, borderRadius: 8, padding: "10px 12px", marginBottom: 10, border: `1px solid ${cfg.border}` }}>
                        <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Delivery Mode</p>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                          <Icon icon={cfg.icon} width={18} height={18} color={cfg.color} />
                          <p style={{ margin: 0, fontWeight: 600, fontSize: FONT_SIZE.base, color: cfg.color }}>{cfg.label}</p>
                        </div>
                      </div>
                    )
                  })()}

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {(sale.items || []).map((item, idx) => (
                      <div key={idx} style={{ display: "grid", gridTemplateColumns: item.price_per_bag !== null ? "1.4fr 0.7fr 0.9fr" : "1.4fr 0.7fr", gap: 8 }}>
                        <div style={{ background: "#f8fafc", borderRadius: 8, padding: "8px 12px" }}>
                          <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Product</p>
                          <p style={{ margin: "2px 0 0", fontWeight: 600, fontSize: FONT_SIZE.base, color: "#0f172a" }}>{item.product}</p>
                        </div>
                        <div style={{ background: "#f8fafc", borderRadius: 8, padding: "8px 12px" }}>
                          <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Bags</p>
                          <p style={{ margin: "2px 0 0", fontWeight: 600, fontSize: FONT_SIZE.base, color: "#0f172a" }}>{item.quantity}</p>
                        </div>
                        {item.price_per_bag !== null && (
                          <div style={{ background: "#f8fafc", borderRadius: 8, padding: "8px 12px" }}>
                            <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>Price/Bag</p>
                            <p style={{ margin: "2px 0 0", fontWeight: 600, fontSize: FONT_SIZE.base, color: "#0f172a" }}>₦{item.price_per_bag.toLocaleString()}</p>
                          </div>
                        )}
                      </div>
                    ))}
                    </div>

                  <div title="Balance immediately after this sale was entered in the system" style={{ display: "flex", alignItems: "center", gap: 8, background: "#f0f7ff", borderRadius: 8, padding: "10px 14px", marginTop: 12, border: "1px solid #bfdbfe" }}>
                    <Icon icon="mdi:package-variant" width={18} color="#0070f3" />
                    <span style={{ fontSize: FONT_SIZE.sm, color: "#475569", fontWeight: 500 }}>Total bags remaining:</span>
                    <span style={{ fontSize: FONT_SIZE.lg, fontWeight: 700, color: "#0070f3" }}>{(stockBalances.get(sale.sale_id) ?? 0).toLocaleString()}</span>
                    <span style={{ fontSize: FONT_SIZE.xs, color: "#64748b" }}>bags</span>
                  </div>

                  {sale.status === "Rejected" && (
                    <button
                      onClick={() => openEditModal(sale)}
                      style={{ width: "100%", padding: "10px 14px", marginTop: 4, background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, transition: "all 0.2s" }}
                      onMouseEnter={e => { e.currentTarget.style.background = "#0056d4" }}
                      onMouseLeave={e => { e.currentTarget.style.background = "#0070f3" }}
                    >
                      <Icon icon="mdi:file-edit-outline" width={18} />
                      Edit &amp; Resubmit
                    </button>
                  )}
                </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Stock Tab */}
        {tab === "stock" && (
          <div>
            <p style={{ margin: "0 0 16px 0", fontWeight: 700, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>Current Stock</p>
            {stock.length === 0 && <p style={{ color: "#64748b", fontSize: FONT_SIZE.base }}>No stock data yet.</p>}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {stock.map(s => (
                <div key={s.product} style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: FONT_SIZE.lg, color: "#0f172a" }}>{s.product}</p>
                  <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.lg, color: s.balance === 0 ? "#ef4444" : s.balance < 50 ? "#f5a623" : "#0070f3" }}>
                    {s.balance} <span style={{ fontSize: FONT_SIZE.sm, fontWeight: 500, color: "#64748b", marginLeft: 4 }}>bags</span>
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Confirm Supply Modal */}
      {confirmingStop && (
        <div onClick={() => { setConfirmingStop(null); setSupplyLines([{ product: "", quantity: "" }]); setConfirmError(""); setShowDiscrepancyPrompt(false); setDiscrepancyNote("") }} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", zIndex: 100, padding: isMobile ? 0 : 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "white", borderRadius: isMobile ? "20px 20px 0 0" : 12, padding: isMobile ? "28px 20px" : 32, width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)" }}>
            <h3 style={{ margin: "0 0 6px 0", fontSize: FONT_SIZE.xl, fontWeight: 700, color: "#0f172a" }}>Confirm Supply</h3>
            <p style={{ color: "#94a3b8", fontSize: FONT_SIZE.sm, margin: "0 0 4px 0" }}>
              {confirmingStop.plate_number} · {confirmingStop.driver_name}
            </p>
            <p style={{ color: "#64748b", fontSize: FONT_SIZE.sm, margin: "0 0 20px 0" }}>
              Total: <strong>{confirmingStop.quantity_offloaded} bags</strong>
            </p>

            <p style={{ fontWeight: 700, fontSize: FONT_SIZE.base, margin: "0 0 4px 0", color: "#0f172a" }}>Breakdown by Product *</p>
            <p style={{ fontSize: FONT_SIZE.xs, color: "#94a3b8", margin: "0 0 12px 0" }}>Total should match bags delivered</p>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
              {supplyLines.map((line, i) => (
                <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", width: "100%" }}>
                  <ModernInput
                    as="select"
                    value={line.product}
                    onChange={e => updateSupplyLine(i, "product", e.target.value)}
                    style={{ flex: 1, minWidth: 0, padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box" }}
                  >
                    <option value="">Select product</option>
                    {allProducts.map(p => (<option key={p} value={p}>{p}</option>))}
                  </ModernInput>
                  <ModernInput
                    type="number"
                    placeholder="Qty"
                    value={line.quantity}
                    onChange={e => updateSupplyLine(i, "quantity", e.target.value)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "-" || e.key === "e") e.preventDefault() }}
                    style={{ flex: 1, width: isMobile ? 90 : 110, flexShrink: 0, padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box" }}
                  />
                  {supplyLines.length > 1 && (
                    <button onClick={() => removeSupplyLine(i)} style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: 18, lineHeight: 1, padding: 0, width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
                  )}
                </div>
              ))}
            </div>

            <div style={{ padding: "8px 12px", background: "#f8fafc", borderRadius: 6, marginBottom: 16, border: "1px solid #e2e8f0" }}>
              <p style={{ margin: 0, fontSize: FONT_SIZE.sm, color: "#0f172a" }}>
                Total entered: <strong style={{ color: supplyLines.reduce((s, l) => s + (parseInt(l.quantity) || 0), 0) === confirmingStop.quantity_offloaded ? "#16a34a" : "#f5a623" }}>
                  {supplyLines.reduce((s, l) => s + (parseInt(l.quantity) || 0), 0)}
                </strong> / {confirmingStop.quantity_offloaded}
              </p>
            </div>

            <button onClick={addSupplyLine} style={{ width: "100%", padding: "8px 12px", background: "white", border: "1px dashed #0070f3", color: "#0070f3", borderRadius: 6, cursor: "pointer", fontSize: FONT_SIZE.sm, fontWeight: 600, marginBottom: 20, minHeight: 40 }}>
              + Add Product Line
            </button>

            {showDiscrepancyPrompt && (
              <div style={{ padding: 16, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <Icon icon="mdi:alert-circle" width={20} color="#d97706" />
                  <p style={{ margin: 0, fontWeight: 700, fontSize: FONT_SIZE.sm, color: "#92400e" }}>Quantity Mismatch Detected</p>
                </div>
                <p style={{ margin: "0 0 12px", fontSize: FONT_SIZE.sm, color: "#78350f" }}>
                  Your count (<strong>{supplyLines.reduce((s, l) => s + (parseInt(l.quantity) || 0), 0)}</strong>) differs from the driver&apos;s quantity (<strong>{confirmingStop.quantity_offloaded}</strong>). Please explain the difference.
                </p>
                <textarea
                  value={discrepancyNote}
                  onChange={e => { setDiscrepancyNote(e.target.value); setConfirmError("") }}
                  placeholder="e.g. 2 bags were damaged during offloading"
                  rows={3}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #fbbf24", fontSize: FONT_SIZE.sm, resize: "vertical", boxSizing: "border-box", fontFamily: "inherit", background: "white", color: "#0f172a" }}
                />
              </div>
            )}

            {confirmError && <div style={{ padding: 12, background: "#fef2f2", borderLeft: "4px solid #ef4444", borderRadius: 4, marginBottom: 16, color: "#b91c1c", fontSize: FONT_SIZE.sm }}>{confirmError}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button onClick={() => { setConfirmingStop(null); setSupplyLines([{ product: "", quantity: "" }]); setConfirmError(""); setShowDiscrepancyPrompt(false); setDiscrepancyNote("") }} style={{ padding: "12px 16px", background: "white", border: "1px solid #cbd5e1", color: "#475569", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}>Cancel</button>
              {showDiscrepancyPrompt ? (
                <button onClick={() => { setShowDiscrepancyPrompt(false); setConfirmError(""); setDiscrepancyNote("") }} style={{ padding: "12px 16px", background: "white", border: "1px solid #0070f3", color: "#0070f3", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}>
                  Back to Edit
                </button>
              ) : (
                <button onClick={handleConfirmSupply} disabled={confirmLoading} style={{ padding: "12px 16px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: confirmLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, opacity: confirmLoading ? 0.7 : 1, minHeight: 44 }}>
                  {confirmLoading ? "Confirming..." : "Confirm Supply"}
                </button>
              )}
            </div>

            {showDiscrepancyPrompt && (
              <button onClick={handleConfirmSupply} disabled={confirmLoading} style={{ width: "100%", padding: "12px 16px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: confirmLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, opacity: confirmLoading ? 0.7 : 1, minHeight: 44, marginTop: 10 }}>
                {confirmLoading ? "Confirming..." : "Confirm with Discrepancy"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dispute Supply Modal */}
      {disputingStop && (
        <div onClick={closeDisputeModal} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", zIndex: 100, padding: isMobile ? 0 : 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "white", borderRadius: isMobile ? "20px 20px 0 0" : 12, padding: isMobile ? "28px 20px" : 32, width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
              <div style={{ width: 36, height: 36, borderRadius: "50%", background: "#fee2e2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon icon="mdi:alert-circle-outline" width={20} color="#dc2626" />
              </div>
              <h3 style={{ margin: 0, fontSize: FONT_SIZE.xl, fontWeight: 700, color: "#0f172a" }}>Dispute Supply</h3>
            </div>
            <p style={{ color: "#94a3b8", fontSize: FONT_SIZE.sm, margin: "0 0 4px 0" }}>
              {disputingStop.plate_number} · {disputingStop.driver_name}
            </p>
            <p style={{ color: "#64748b", fontSize: FONT_SIZE.sm, margin: "0 0 16px 0" }}>
              Delivered: <strong>{disputingStop.quantity_offloaded} bags</strong>
            </p>

            <div style={{ padding: 14, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, marginBottom: 16 }}>
              <p style={{ margin: 0, fontSize: FONT_SIZE.sm, color: "#92400e" }}>
                Use this when the delivery is wrong — for example the driver offloaded at the wrong store or the bags belong to another customer. The stop will be marked disputed and ATC will reassign it.
              </p>
            </div>

            <label style={{ display: "block", fontWeight: 600, fontSize: FONT_SIZE.sm, color: "#0f172a", marginBottom: 6 }}>What is wrong with this supply? *</label>
            <textarea
              value={disputeReason}
              onChange={e => { setDisputeReason(e.target.value); setDisputeError("") }}
              placeholder="e.g. This delivery belongs to Reserve Store, not Calabar Mini Depot"
              rows={4}
              maxLength={500}
              style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: FONT_SIZE.sm, resize: "vertical", boxSizing: "border-box", fontFamily: "inherit", background: "white", color: "#0f172a", outline: "none" }}
            />
            <p style={{ margin: "6px 0 16px", fontSize: FONT_SIZE.xs, color: "#94a3b8", textAlign: "right" }}>{disputeReason.trim().length} / 500</p>

            {disputeError && <div style={{ padding: 12, background: "#fef2f2", borderLeft: "4px solid #ef4444", borderRadius: 4, marginBottom: 16, color: "#b91c1c", fontSize: FONT_SIZE.sm }}>{disputeError}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button onClick={closeDisputeModal} disabled={disputeLoading} style={{ padding: "12px 16px", background: "white", border: "1px solid #cbd5e1", color: "#475569", borderRadius: 8, cursor: disputeLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}>
                Cancel
              </button>
              <button onClick={handleDisputeSupply} disabled={disputeLoading} style={{ padding: "12px 16px", background: "#dc2626", color: "white", border: "none", borderRadius: 8, cursor: disputeLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, opacity: disputeLoading ? 0.7 : 1, minHeight: 44 }}>
                {disputeLoading ? "Disputing..." : "Dispute Supply"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Log Sale Modal */}
      {showSaleModal && (
        <div onClick={() => { 
          setShowSaleModal(false)
          setSaleLines([{ product: "", quantity: "", price_per_bag: "" }])
          setSaleCustomer(null)
          setSalePayment("")
          setSaleError("")
          setDeliveryMode("self")
          setSaleTricycleId("")
          setTricycleSearch("")
          setSaleTruckPlate("")
          setTruckSearch("")
          setSaleType("direct")
          setSaleBroker(null)
          setBrokerSearch("")
          setSaleDriver(null)
          setDriverSearch("")
          setSaleDate(new Date().toISOString().split("T")[0])
        }} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", zIndex: 100, padding: isMobile ? 0 : 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "white", borderRadius: isMobile ? "20px 20px 0 0" : 12, padding: isMobile ? "28px 20px" : 32, width: "100%", maxWidth: 600, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <h3 style={{ margin: 0, fontSize: FONT_SIZE.xl, fontWeight: 700, color: "#0f172a" }}>Log Sales</h3>
              <button onClick={() => {
                setShowSaleModal(false)
                setSaleLines([{ product: "", quantity: "", price_per_bag: "" }])
                setSaleCustomer(null)
                setSalePayment("")
                setSaleError("")
                setDeliveryMode("self")
                setSaleTricycleId("")
                setTricycleSearch("")
                setSaleTruckPlate("")
                setTruckSearch("")
                setSaleType("direct")
                setSaleBroker(null)
                setBrokerSearch("")
                setSaleDriver(null)
                setDriverSearch("")
              }} style={{ background: "none", border: "none", cursor: "pointer", color: "#94a3b8", padding: 4, display: "flex" }}>
                <Icon icon="mdi:close" width={22} />
              </button>
            </div>

            {/* Sale Type Segmented Control */}
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: "block", fontWeight: 600, fontSize: FONT_SIZE.sm, color: "#475569", marginBottom: 8 }}>Sale Type *</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                {([
                  { value: "direct" as const, label: "Direct Sale", icon: "mdi:account-cash", color: "#10b981" },
                  { value: "truck_load_out" as const, label: "Truck Load Out", icon: "mdi:truck-fast-outline", color: "#0070f3" },
                  { value: "broker" as const, label: "Broker-Linked", icon: "mdi:handshake", color: "#f59e0b" },
                ]).map(t => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => { setSaleType(t.value); setSaleError(""); if (t.value !== "broker" && salePayment === "Broker") setSalePayment("") }}
                    style={{
                      padding: isMobile ? "10px 8px" : "10px 12px", borderRadius: 8, cursor: "pointer",
                      border: `2px solid ${saleType === t.value ? t.color : "#e2e8f0"}`,
                      background: saleType === t.value ? `${t.color}15` : "white",
                      color: saleType === t.value ? t.color : "#64748b",
                      fontWeight: saleType === t.value ? 700 : 500, fontSize: FONT_SIZE.xs,
                      display: "flex", flexDirection: "column", alignItems: "center", gap: 4, minHeight: 52,
                      transition: "all 0.2s",
                    }}
                  >
                    <Icon icon={t.icon} width={18} />
                    {t.label}
                  </button>
                ))}
              </div>
              {saleType === "truck_load_out" && (
                <p style={{ margin: "8px 0 0", fontSize: FONT_SIZE.xs, color: "#0070f3", lineHeight: 1.4 }}>
                  Dispatch record — no price, no broker, goods loaded onto a KBNL truck for a trip. Not counted as store revenue.
                </p>
              )}
              {saleType === "broker" && deliveryMode === "truck" && (
                <div style={{ marginTop: 8, padding: "8px 12px", background: "#fffbeb", borderRadius: 6, border: "1px solid #fde68a", display: "flex", alignItems: "flex-start", gap: 8 }}>
                  <Icon icon="mdi:information-outline" width={16} color="#d97706" style={{ flexShrink: 0, marginTop: 1 }} />
                  <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#92400e", lineHeight: 1.5 }}>
                    If goods are going to a specific customer via this broker, Broker-linked is correct. If loading onto a truck for a trip/dispatch with no specific customer, use <strong>Truck Load Out</strong> instead.
                  </p>
                </div>
              )}
            </div>

            {/* Products Section */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <label style={{ fontWeight: 700, fontSize: FONT_SIZE.base, color: "#0f172a" }}>Products *</label>
                <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>{saleLines.length} product(s)</p>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
                {saleLines.map((line, i) => (
                  <div key={i} style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1fr " + (saleType !== "direct" ? "0fr" : "1fr") + " auto", gap: 8, alignItems: "center" }}>
                    <ModernInput
                      as="select"
                      value={line.product}
                      onChange={e => updateSaleLine(i, "product", e.target.value)}
                      style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                    >
                      <option value="">Select product</option>
                      {stock.filter(s => s.balance > 0).map(s => (
                        <option key={s.product} value={s.product}>{s.product} ({s.balance})</option>
                      ))}
                    </ModernInput>

                    <ModernInput
                      type="number"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={e => updateSaleLine(i, "quantity", e.target.value)}
                      style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                    />

                    {saleType === "direct" && (
                      <ModernInput
                        type="text"
                        inputMode="numeric"
                        placeholder="Price per bag"
                        value={line.price_per_bag}
                        onChange={e => updateSaleLine(i, "price_per_bag", formatAmount(e.target.value))}
                        style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                      />
                    )}

                    {saleLines.length > 1 && (
                      <button onClick={() => removeSaleLine(i)} style={{ background: "none", border: "none", cursor: "pointer", color: "#ef4444", fontSize: 18, lineHeight: 1, padding: 0, width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
                    )}
                  </div>
                ))}
              </div>

              <button onClick={addSaleLine} style={{ width: "100%", padding: "8px 12px", background: "white", border: "1px dashed #0070f3", color: "#0070f3", borderRadius: 6, cursor: "pointer", fontSize: FONT_SIZE.sm, fontWeight: 600, minHeight: 40 }}>
                + Add Another Product
              </button>
            </div>

            {/* Broker Selection */}
            {saleType === "broker" && (
              <div style={{ marginBottom: 16, position: "relative" }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Broker *</label>
                {brokers.length === 0
                  ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No brokers available.</p>
                  : (
                    <div style={{ position: "relative" }}>
                      <ModernInput
                        type="text"
                        placeholder="Search broker…"
                        value={brokerSearch}
                        onChange={e => { setBrokerSearch(e.target.value); setBrokerDropOpen(true) }}
                        onFocus={() => setBrokerDropOpen(true)}
                        onBlur={() => setTimeout(() => setBrokerDropOpen(false), 150)}
                        style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                      />
                      {brokerDropOpen && (
                        <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                          {brokers
                            .filter(b => b.broker_name.toLowerCase().includes(brokerSearch.toLowerCase()))
                            .map(b => (
                              <li
                                key={b.broker_id}
                                onMouseDown={() => { setSaleBroker(b); setBrokerSearch(b.broker_name); setBrokerDropOpen(false); setSaleError("") }}
                                style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: saleBroker?.broker_id === b.broker_id ? "#eff6ff" : "white", borderRadius: 6 }}
                              >
                                {b.broker_name}
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )
                }
                {saleBroker && (
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#eff6ff", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>
                    Selected: {saleBroker.broker_name}
                  </div>
                )}
              </div>
            )}

            {/* Customer Name */}
            {saleType !== "truck_load_out" && (
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Customer Name <span style={{ fontWeight: 400, color: "#94a3b8" }}>(optional)</span></label>
                <CustomerSelector 
                  onSelect={(c: Customer) => { setSaleCustomer(c); setSaleError("") }} 
                  allowUnsavedNew={true}
                  initialValue={saleCustomer?.full_name || ""}
                />
                {saleCustomer && (
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#eff6ff", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>
                    Selected: {saleCustomer.full_name}
                  </div>
                )}
              </div>
            )}

            {/* Delivery Mode / Truck Selection */}
            {saleType === "truck_load_out" ? (
              <>
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Truck Being Loaded *</label>
                {trucks.length === 0
                  ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No trucks available.</p>
                  : (
                    <div style={{ position: "relative" }}>
                      <ModernInput
                        type="text"
                        placeholder="Search truck…"
                        value={truckSearch}
                        onChange={e => { setTruckSearch(e.target.value); setTruckDropOpen(true) }}
                        onFocus={() => setTruckDropOpen(true)}
                        onBlur={() => setTimeout(() => setTruckDropOpen(false), 150)}
                        style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                      />
                      {truckDropOpen && (
                        <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                          {trucks
                            .filter(t => t.plate_number.toLowerCase().includes(truckSearch.toLowerCase()) || (t.kbnl_truck_no || "").toLowerCase().includes(truckSearch.toLowerCase()))
                            .map(t => (
                              <li
                                key={t.plate_number}
                                onMouseDown={() => { setSaleTruckPlate(t.plate_number); setTruckSearch(`${t.plate_number}${t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}`); setTruckDropOpen(false); setSaleError("") }}
                                style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: saleTruckPlate === t.plate_number ? "#eff6ff" : "white", borderRadius: 6 }}
                              >
                                {t.plate_number}{t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )
                }
              </div>
              <div style={{ marginBottom: 16, position: "relative" }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Driver *</label>
                {drivers.length === 0
                  ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No drivers available.</p>
                  : (
                    <div style={{ position: "relative" }}>
                      <ModernInput
                        type="text"
                        placeholder="Search driver…"
                        value={driverSearch}
                        onChange={e => { setDriverSearch(e.target.value); setSaleDriver(null); setDriverDropOpen(true) }}
                        onFocus={() => setDriverDropOpen(true)}
                        onBlur={() => setTimeout(() => setDriverDropOpen(false), 150)}
                        style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                      />
                      {driverDropOpen && (
                        <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                          {drivers
                            .filter(d => d.full_name.toLowerCase().includes(driverSearch.toLowerCase()))
                            .map(d => (
                              <li key={d.driver_id} style={{ padding: "4px", borderRadius: 6, background: saleDriver?.driver_id === d.driver_id ? "#eff6ff" : "white" }}>
                                <button
                                  type="button"
                                  onMouseDown={e => { e.preventDefault(); setSaleDriver(d); setDriverSearch(d.full_name); setDriverDropOpen(false); setSaleError("") }}
                                  style={{ width: "100%", padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: "transparent", border: "none", textAlign: "left", fontWeight: saleDriver?.driver_id === d.driver_id ? 600 : 400, color: "#0f172a", borderRadius: 4 }}
                                >
                                  {d.full_name}
                                </button>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )
                }
                {saleDriver && (
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#eff6ff", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>
                    Selected: {saleDriver.full_name}
                  </div>
                )}
              </div>
              </>
            ) : (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Delivery Mode</label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                    {(["self", "tricycle", "truck"] as const).map(type => (
                      <button
                        key={type}
                        onClick={() => { setDeliveryMode(type); setSaleTricycleId(""); setSaleTruckPlate(""); setTruckSearch(""); setSaleError("") }}
                        style={{
                          padding: "10px 12px", borderRadius: 8, cursor: "pointer",
                          border: `1.5px solid ${deliveryMode === type ? "#0070f3" : "#e2e8f0"}`,
                          background: deliveryMode === type ? "#0070f3" : "white",
                          color: deliveryMode === type ? "white" : "#64748b",
                          fontWeight: deliveryMode === type ? 600 : 500, fontSize: FONT_SIZE.sm, minHeight: 44,
                        }}
                      >
                        {type === "self" ? "Self" : type === "truck" ? "Truck" : "Tricycle"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tricycle Selection */}
                {deliveryMode === "tricycle" && (
                  <div style={{ marginBottom: 16, position: "relative" }}>
                    <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Tricycle *</label>
                    {tricycles.length === 0
                      ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No tricycles available.</p>
                      : (
                        <div style={{ position: "relative" }}>
                          <ModernInput
                            type="text"
                            placeholder="Search tricycle…"
                            value={tricycleSearch}
                            onChange={e => { setTricycleSearch(e.target.value); setTricycleDropOpen(true) }}
                            onFocus={() => setTricycleDropOpen(true)}
                            onBlur={() => setTimeout(() => setTricycleDropOpen(false), 150)}
                            style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                          />
                          {tricycleDropOpen && (
                            <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                              {tricycles
                                .filter(t => t.tricycle_number.toLowerCase().includes(tricycleSearch.toLowerCase()))
                                .map(t => (
                                  <li
                                    key={t.tricycle_id}
                                    onMouseDown={() => { setSaleTricycleId(t.tricycle_id); setTricycleSearch(t.tricycle_number); setTricycleDropOpen(false); setSaleError("") }}
                                    style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: saleTricycleId === t.tricycle_id ? "#eff6ff" : "white", borderRadius: 6 }}
                                  >
                                    {t.tricycle_number}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      )
                    }
                  </div>
                )}

                {/* Truck Selection (direct or broker with truck delivery) */}
                {deliveryMode === "truck" && (
                  <div style={{ marginBottom: 16, position: "relative" }}>
                    <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Truck *</label>
                    {trucks.length === 0
                      ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No trucks available.</p>
                      : (
                        <div style={{ position: "relative" }}>
                          <ModernInput
                            type="text"
                            placeholder="Search truck…"
                            value={truckSearch}
                            onChange={e => { setTruckSearch(e.target.value); setTruckDropOpen(true) }}
                            onFocus={() => setTruckDropOpen(true)}
                            onBlur={() => setTimeout(() => setTruckDropOpen(false), 150)}
                            style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                          />
                          {truckDropOpen && (
                            <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                              {trucks
                                .filter(t => t.plate_number.toLowerCase().includes(truckSearch.toLowerCase()) || (t.kbnl_truck_no || "").toLowerCase().includes(truckSearch.toLowerCase()))
                                .map(t => (
                                  <li
                                    key={t.plate_number}
                                    onMouseDown={() => { setSaleTruckPlate(t.plate_number); setTruckSearch(`${t.plate_number}${t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}`); setTruckDropOpen(false); setSaleError("") }}
                                    style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: saleTruckPlate === t.plate_number ? "#eff6ff" : "white", borderRadius: 6 }}
                                  >
                                    {t.plate_number}{t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      )
                    }
                    {saleTruckPlate && (
                      <div style={{ marginTop: 8, padding: "8px 12px", background: "#fefce8", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#ca8a04", fontWeight: 500, border: "1px solid #fde68a" }}>
                        Selected: {saleTruckPlate}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Sale Date */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Date of Sale</label>
              <ModernInput
                type="date"
                value={saleDate}
                onChange={e => { setSaleDate(e.target.value); setSaleError("") }}
                style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
              />
            </div>

            {/* Payment Mode */}
            {saleType !== "truck_load_out" && (
              <div style={{ marginBottom: 24 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Payment Mode *</label>
                <ModernInput
                  as="select"
                  value={salePayment}
                  onChange={e => { setSalePayment(e.target.value); setSaleError("") }}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                >
                  <option value="">Select payment mode</option>
                  {PAYMENT_MODES.filter(m => saleType === "broker" || m !== "Broker").map(m => (<option key={m} value={m}>{m}</option>))}
                </ModernInput>
              </div>
            )}

            {salePayment === "Transfer" && (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Bank *</label>
                  <ModernInput
                    as="select"
                    value={saleBank}
                    onChange={e => { setSaleBank(e.target.value); setSaleError("") }}
                    style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                  >
                    <option value="">Select bank</option>
                    {BANKS.map(b => (<option key={b} value={b}>{b}</option>))}
                  </ModernInput>
                </div>
                <div style={{ marginBottom: 24 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Depositor Name *</label>
                  <ModernInput
                    value={saleDepositor}
                    onChange={e => { setSaleDepositor(e.target.value); setSaleError("") }}
                    placeholder="Name on bank account"
                    style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                  />
                </div>
              </>
            )}

            {saleError && <div style={{ padding: 12, background: "#fef2f2", borderLeft: "4px solid #ef4444", borderRadius: 4, marginBottom: 16, color: "#b91c1c", fontSize: FONT_SIZE.sm }}>{saleError}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button onClick={() => { 
                setShowSaleModal(false)
                setSaleLines([{ product: "", quantity: "", price_per_bag: "" }])
                setSaleCustomer(null)
                setSalePayment("")
                setSaleBank("")
                setSaleDepositor("")
                setSaleError("")
                setDeliveryMode("self")
                setSaleTricycleId("")
                setTricycleSearch("")
                setSaleTruckPlate("")
                setTruckSearch("")
                setSaleType("direct")
                setSaleBroker(null)
                setBrokerSearch("")
                setSaleDate(dayjs().format("YYYY-MM-DD"))
              }} style={{ padding: "12px 16px", background: "white", border: "1px solid #cbd5e1", color: "#475569", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}>Cancel</button>
              <button onClick={handleLogSale} disabled={saleLoading} style={{ padding: "12px 16px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: saleLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, opacity: saleLoading ? 0.7 : 1, minHeight: 44 }}>
                {saleLoading ? "Logging..." : `Log ${saleLines.filter(l => l.product).length} Sale(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit & Resubmit Modal */}
      {editingGroup && (
        <div onClick={closeEditModal} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", zIndex: 100, padding: isMobile ? 0 : 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "white", borderRadius: isMobile ? "20px 20px 0 0" : 12, padding: isMobile ? "28px 20px" : 32, width: "100%", maxWidth: 600, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: FONT_SIZE.xl, fontWeight: 700, color: "#0f172a" }}>Edit &amp; Resubmit Sale</h3>
              <button onClick={closeEditModal} style={{ background: "none", border: "none", cursor: "pointer", color: "#94a3b8", padding: 4, display: "flex" }}>
                <Icon icon="mdi:close" width={22} />
              </button>
            </div>

            {editingGroup.status === "Rejected" && editingGroup.rejection_reason && (
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16, padding: 12, background: "#fef2f2", borderRadius: 8, border: "1px solid #fecaca" }}>
                <div style={{ background: "#ef4444", color: "white", padding: 3, borderRadius: "50%", flexShrink: 0, marginTop: 1 }}>
                  <Icon icon="mdi:close" width={12} height={12} />
                </div>
                <div style={{ flex: 1 }}>
                  <p style={{ margin: "0 0 4px 0", color: "#ef4444", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>Rejected — fix the issues below and resubmit</p>
                  <div style={{ padding: "8px 10px", background: "white", borderRadius: 6, border: "1px solid #fecaca", color: "#7f1d1d", fontSize: FONT_SIZE.xs, fontStyle: "italic" }}>
                    &ldquo;{editingGroup.rejection_reason}&rdquo;
                  </div>
                  {editingGroup.goods_returned === false && (
                    <p style={{ margin: "6px 0 0", color: "#b45309", fontSize: FONT_SIZE.xs, fontWeight: 600 }}>
                      Bags did not return — stock stayed deducted.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div style={{ marginBottom: 20 }}>
              <label style={{ display: "block", fontWeight: 600, fontSize: FONT_SIZE.sm, color: "#475569", marginBottom: 8 }}>Sale Type</label>
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                <span style={{
                  padding: "4px 10px", borderRadius: 6, fontSize: FONT_SIZE.xs, fontWeight: 600,
                  background: editingGroup.sale_type === "truck_load_out" ? "#fff7ed" : editingGroup.sale_type === "broker" ? "#fffbeb" : "#ecfdf5",
                  color: editingGroup.sale_type === "truck_load_out" ? "#ea580c" : editingGroup.sale_type === "broker" ? "#d97706" : "#16a34a",
                }}>
                  {editingGroup.sale_type === "truck_load_out" ? "Truck Load Out" : editingGroup.sale_type === "broker" ? "Broker-Linked" : "Direct Sale"}
                </span>
                {editingGroup.broker_name && (
                  <span style={{ fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>Broker: {editingGroup.broker_name}</span>
                )}
                <span style={{ marginLeft: "auto", fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>
                  Resubmitting will set status to {editingGroup.sale_type === "broker" ? "Pending" : "Confirmed"}
                </span>
              </div>
            </div>

            {/* Products Section */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <label style={{ fontWeight: 700, fontSize: FONT_SIZE.base, color: "#0f172a" }}>Products *</label>
                <p style={{ margin: 0, fontSize: FONT_SIZE.xs, color: "#94a3b8" }}>{editLines.length} product(s)</p>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
                {editLines.map((line, i) => (
                  <div key={i} style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "2fr 1fr " + (editingGroup.sale_type !== "direct" ? "0fr" : "1fr"), gap: 8, alignItems: "center" }}>
                    <ModernInput
                      as="select"
                      value={line.product}
                      onChange={e => updateEditLine(i, "product", e.target.value)}
                      style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                    >
                      <option value="">Select product</option>
                      {allProducts.map(p => (<option key={p} value={p}>{p}</option>))}
                    </ModernInput>

                    <ModernInput
                      type="number"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={e => updateEditLine(i, "quantity", e.target.value)}
                      onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "-" || e.key === "e") e.preventDefault() }}
                      style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                    />

                    {editingGroup.sale_type === "direct" && (
                      <ModernInput
                        type="text"
                        inputMode="numeric"
                        placeholder="Price per bag"
                        value={line.price_per_bag}
                        onChange={e => updateEditLine(i, "price_per_bag", formatAmount(e.target.value))}
                        style={{ padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.sm, boxSizing: "border-box", minHeight: 44 }}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Customer Name */}
            {editingGroup.sale_type !== "truck_load_out" && (
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Customer Name <span style={{ fontWeight: 400, color: "#94a3b8" }}>(optional)</span></label>
                <CustomerSelector
                  onSelect={(c: Customer) => { setEditCustomer(c); setEditError("") }}
                  allowUnsavedNew={true}
                  initialValue={editCustomer?.full_name || ""}
                />
                {editCustomer && (
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#eff6ff", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>
                    Selected: {editCustomer.full_name}
                  </div>
                )}
              </div>
            )}

            {/* Delivery Mode / Truck Selection */}
            {editingGroup.sale_type === "truck_load_out" ? (
              <>
              <div style={{ marginBottom: 16 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Truck Being Loaded *</label>
                {trucks.length === 0
                  ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No trucks available.</p>
                  : (
                    <div style={{ position: "relative" }}>
                      <ModernInput
                        type="text"
                        placeholder="Search truck…"
                        value={editTruckSearch}
                        onChange={e => { setEditTruckSearch(e.target.value); setEditTruckDropOpen(true) }}
                        onFocus={() => setEditTruckDropOpen(true)}
                        onBlur={() => setTimeout(() => setEditTruckDropOpen(false), 150)}
                        style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                      />
                      {editTruckDropOpen && (
                        <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                          {trucks
                            .filter(t => t.plate_number.toLowerCase().includes(editTruckSearch.toLowerCase()) || (t.kbnl_truck_no || "").toLowerCase().includes(editTruckSearch.toLowerCase()))
                            .map(t => (
                              <li
                                key={t.plate_number}
                                onMouseDown={() => { setEditTruckPlate(t.plate_number); setEditTruckSearch(`${t.plate_number}${t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}`); setEditTruckDropOpen(false); setEditError("") }}
                                style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: editTruckPlate === t.plate_number ? "#eff6ff" : "white", borderRadius: 6 }}
                              >
                                {t.plate_number}{t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )
                }
              </div>
              <div style={{ marginBottom: 16, position: "relative" }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Driver *</label>
                {drivers.length === 0
                  ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No drivers available.</p>
                  : (
                    <div style={{ position: "relative" }}>
                      <ModernInput
                        type="text"
                        placeholder="Search driver…"
                        value={editDriverSearch}
                        onChange={e => { setEditDriverSearch(e.target.value); setEditDriver(null); setEditDriverDropOpen(true) }}
                        onFocus={() => setEditDriverDropOpen(true)}
                        onBlur={() => setTimeout(() => setEditDriverDropOpen(false), 150)}
                        style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                      />
                      {editDriverDropOpen && (
                        <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                          {drivers
                            .filter(d => d.full_name.toLowerCase().includes(editDriverSearch.toLowerCase()))
                            .map(d => (
                              <li key={d.driver_id} style={{ padding: "4px", borderRadius: 6, background: editDriver?.driver_id === d.driver_id ? "#eff6ff" : "white" }}>
                                <button
                                  type="button"
                                  onMouseDown={e => { e.preventDefault(); setEditDriver(d); setEditDriverSearch(d.full_name); setEditDriverDropOpen(false); setEditError("") }}
                                  style={{ width: "100%", padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: "transparent", border: "none", textAlign: "left", fontWeight: editDriver?.driver_id === d.driver_id ? 600 : 400, color: "#0f172a", borderRadius: 4 }}
                                >
                                  {d.full_name}
                                </button>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>
                  )
                }
                {editDriver && (
                  <div style={{ marginTop: 8, padding: "8px 12px", background: "#eff6ff", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#0070f3", fontWeight: 500 }}>
                    Selected: {editDriver.full_name}
                  </div>
                )}
              </div>
              </>
            ) : (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Delivery Mode</label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                    {(["self", "tricycle", "truck"] as const).map(type => (
                      <button
                        key={type}
                        onClick={() => { setEditDeliveryMode(type); setEditTricycleId(""); setEditTricycleSearch(""); setEditTruckPlate(""); setEditTruckSearch(""); setEditError("") }}
                        style={{
                          padding: "10px 12px", borderRadius: 8, cursor: "pointer",
                          border: `1.5px solid ${editDeliveryMode === type ? "#0070f3" : "#e2e8f0"}`,
                          background: editDeliveryMode === type ? "#0070f3" : "white",
                          color: editDeliveryMode === type ? "white" : "#64748b",
                          fontWeight: editDeliveryMode === type ? 600 : 500, fontSize: FONT_SIZE.sm, minHeight: 44,
                        }}
                      >
                        {type === "self" ? "Self" : type === "truck" ? "Truck" : "Tricycle"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tricycle Selection */}
                {editDeliveryMode === "tricycle" && (
                  <div style={{ marginBottom: 16, position: "relative" }}>
                    <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Tricycle *</label>
                    {tricycles.length === 0
                      ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No tricycles available.</p>
                      : (
                        <div style={{ position: "relative" }}>
                          <ModernInput
                            type="text"
                            placeholder="Search tricycle…"
                            value={editTricycleSearch}
                            onChange={e => { setEditTricycleSearch(e.target.value); setEditTricycleDropOpen(true) }}
                            onFocus={() => setEditTricycleDropOpen(true)}
                            onBlur={() => setTimeout(() => setEditTricycleDropOpen(false), 150)}
                            style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                          />
                          {editTricycleDropOpen && (
                            <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                              {tricycles
                                .filter(t => t.tricycle_number.toLowerCase().includes(editTricycleSearch.toLowerCase()))
                                .map(t => (
                                  <li
                                    key={t.tricycle_id}
                                    onMouseDown={() => { setEditTricycleId(t.tricycle_id); setEditTricycleSearch(t.tricycle_number); setEditTricycleDropOpen(false); setEditError("") }}
                                    style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: editTricycleId === t.tricycle_id ? "#eff6ff" : "white", borderRadius: 6 }}
                                  >
                                    {t.tricycle_number}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      )
                    }
                  </div>
                )}

                {/* Truck Selection */}
                {editDeliveryMode === "truck" && (
                  <div style={{ marginBottom: 16, position: "relative" }}>
                    <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Truck *</label>
                    {trucks.length === 0
                      ? <p style={{ fontSize: FONT_SIZE.sm, color: "#94a3b8", margin: 0 }}>No trucks available.</p>
                      : (
                        <div style={{ position: "relative" }}>
                          <ModernInput
                            type="text"
                            placeholder="Search truck…"
                            value={editTruckSearch}
                            onChange={e => { setEditTruckSearch(e.target.value); setEditTruckDropOpen(true) }}
                            onFocus={() => setEditTruckDropOpen(true)}
                            onBlur={() => setTimeout(() => setEditTruckDropOpen(false), 150)}
                            style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                          />
                          {editTruckDropOpen && (
                            <ul style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, background: "white", border: "1px solid #e2e8f0", borderRadius: 8, listStyle: "none", margin: 0, padding: 4, maxHeight: 200, overflowY: "auto", zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
                              {trucks
                                .filter(t => t.plate_number.toLowerCase().includes(editTruckSearch.toLowerCase()) || (t.kbnl_truck_no || "").toLowerCase().includes(editTruckSearch.toLowerCase()))
                                .map(t => (
                                  <li
                                    key={t.plate_number}
                                    onMouseDown={() => { setEditTruckPlate(t.plate_number); setEditTruckSearch(`${t.plate_number}${t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}`); setEditTruckDropOpen(false); setEditError("") }}
                                    style={{ padding: "10px 12px", cursor: "pointer", fontSize: FONT_SIZE.base, background: editTruckPlate === t.plate_number ? "#eff6ff" : "white", borderRadius: 6 }}
                                  >
                                    {t.plate_number}{t.kbnl_truck_no ? ` · #${t.kbnl_truck_no}` : ""}
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      )
                    }
                    {editTruckPlate && (
                      <div style={{ marginTop: 8, padding: "8px 12px", background: "#fefce8", borderRadius: 6, fontSize: FONT_SIZE.sm, color: "#ca8a04", fontWeight: 500, border: "1px solid #fde68a" }}>
                        Selected: {editTruckPlate}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Payment Mode */}
            {editingGroup.sale_type !== "truck_load_out" && (
              <div style={{ marginBottom: 24 }}>
                <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Payment Mode *</label>
                <ModernInput
                  as="select"
                  value={editPayment}
                  onChange={e => { setEditPayment(e.target.value); setEditError("") }}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                >
                  <option value="">Select payment mode</option>
                  {["Transfer", "POS", "Broker"].filter(m => editingGroup.sale_type === "broker" || m !== "Broker").map(m => (<option key={m} value={m}>{m}</option>))}
                </ModernInput>
              </div>
            )}

            {editPayment === "Transfer" && (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Bank *</label>
                  <ModernInput
                    as="select"
                    value={editBank}
                    onChange={e => { setEditBank(e.target.value); setEditError("") }}
                    style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                  >
                    <option value="">Select bank</option>
                    {BANKS.map(b => (<option key={b} value={b}>{b}</option>))}
                  </ModernInput>
                </div>
                <div style={{ marginBottom: 24 }}>
                  <label style={{ display: "block", fontWeight: 600, marginBottom: 6, fontSize: FONT_SIZE.sm, color: "#475569" }}>Depositor Name *</label>
                  <ModernInput
                    value={editDepositor}
                    onChange={e => { setEditDepositor(e.target.value); setEditError("") }}
                    placeholder="Name on bank account"
                    style={{ width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #e0e0e0", fontSize: FONT_SIZE.base, boxSizing: "border-box", minHeight: 44 }}
                  />
                </div>
              </>
            )}

            {editError && <div style={{ padding: 12, background: "#fef2f2", borderLeft: "4px solid #ef4444", borderRadius: 4, marginBottom: 16, color: "#b91c1c", fontSize: FONT_SIZE.sm }}>{editError}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <button onClick={closeEditModal} style={{ padding: "12px 16px", background: "white", border: "1px solid #cbd5e1", color: "#475569", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, minHeight: 44 }}>Cancel</button>
              <button onClick={handleEditSubmit} disabled={editLoading} style={{ padding: "12px 16px", background: "#0070f3", color: "white", border: "none", borderRadius: 8, cursor: editLoading ? "not-allowed" : "pointer", fontWeight: 600, fontSize: FONT_SIZE.md, opacity: editLoading ? 0.7 : 1, minHeight: 44 }}>
                {editLoading ? "Submitting..." : "Edit & Resubmit"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ProfilePictureUpload
        isOpen={showPictureModal}
        onClose={() => setShowPictureModal(false)}
        userId={officer?.officer_id || ""}
        table="store_officers"
        idField="officer_id"
        currentUrl={officer?.profile_picture_url}
        onSuccess={(url) => setOfficer(prev => prev ? { ...prev, profile_picture_url: url } : prev)}
      />

      <ReportModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        userId={officer?.officer_id || ""}
        userRole={Role.StoreOfficer}
      />
    </div>
  )
}
