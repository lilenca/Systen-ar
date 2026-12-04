import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { closeDailyCashSession, firebaseEnabled, findClientByDocument, loadBusinessData, loadCashSessionsForDisplay, loadSalesTotalsPinHash, observeAuthentication, openDailyCashSession, recordCashWithdrawal, recordSalePaymentToFirestore, saveContractToFirestore, saveSaleToFirestore, saveSalesTotalsPinHash, signIn, signOut, renameClientInFirestore, type CashWithdrawal, type DailyCashSession } from './firebase'
import { filterContracts, summarizeContracts } from './contractInsights.js'
import { buildCashCloseSummary, buildCashReconciliation, buildMonthlySellerSummary, defaultProducts, getLocalDateKey, getSaleBalance, getSaleDescription, getSalePaidAmount, getSaleTotal, paymentMethods, saleSellers, type SalePayment, type SaleProduct } from './sales.js'
import { formatGuaraniDifference, parseAmount, roundAmount } from './money.js'
import loginBackground from './assets/login-background.jpg'
import contractLetterhead from './assets/membrete-contrato.png'
import PdfPages from './PdfPages'
import './App.css'

const garmentColors = ['Negro', 'Beige', 'Azul', 'Celeste', 'Gris', 'Marrón']
const CONTRACT_PREFIX = '001'

const isoToDisplayDate = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : ''
}

const displayToIsoDate = (display: string) => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(display)
  if (!match) return ''
  const [, day, month, year] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  const valid = date.getFullYear() === Number(year) && date.getMonth() === Number(month) - 1 && date.getDate() === Number(day)
  return valid ? `${year}-${month}-${day}` : ''
}

function DateInput({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [text, setText] = useState(isoToDisplayDate(value))

  useEffect(() => {
    setText((current) => displayToIsoDate(current) === value ? current : isoToDisplayDate(value))
  }, [value])

  const handleChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8)
    const formatted = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/')
    setText(formatted)
    onChange(displayToIsoDate(formatted))
  }

  const pickerRef = useRef<HTMLInputElement>(null)

  const openPicker = () => {
    const picker = pickerRef.current
    if (!picker) return
    try { picker.showPicker() } catch { picker.focus() }
  }

  return <span className="date-input"><input required inputMode="numeric" autoComplete="off" pattern="\d{2}/\d{2}/\d{4}" title="Formato: dd/mm/aaaa" placeholder="dd/mm/aaaa" maxLength={10} value={text} onChange={(event) => handleChange(event.target.value)} onInvalid={(event) => event.currentTarget.setCustomValidity('Ingresa una fecha válida: dd/mm/aaaa')} onInput={(event) => event.currentTarget.setCustomValidity('')} /><button type="button" className="date-picker-button" aria-label="Abrir calendario" onClick={openPicker}>📅</button><input ref={pickerRef} className="date-picker-native" type="date" tabIndex={-1} aria-hidden="true" value={value} onChange={(event) => onChange(event.target.value)} /></span>
}

const formatParaguayPhone = (raw: string) => {
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('595')) digits = digits.slice(3)
  digits = digits.replace(/^0+/, '').slice(0, 9)
  return digits ? `+595 ${digits}` : ''
}
const MAX_LOGIN_ATTEMPTS = 3
const LOGIN_LOCK_MS = 15 * 60 * 1000
const LOGIN_ATTEMPTS_KEY = 'loginFailedAttempts'
const LOGIN_LOCK_KEY = 'loginLockedUntil'

const readLoginLock = () => {
  const until = Number(localStorage.getItem(LOGIN_LOCK_KEY) || 0)
  if (until > Date.now()) return until
  if (until) {
    localStorage.removeItem(LOGIN_LOCK_KEY)
    localStorage.removeItem(LOGIN_ATTEMPTS_KEY)
  }
  return 0
}

const lockMessage = (until: number) => `Demasiados intentos fallidos. Intenta de nuevo en ${Math.max(1, Math.ceil((until - Date.now()) / 60000))} minuto(s).`

type Contract = {
  id: string
  seller: string
  contractNumber: number
  cashSessionId?: string
  tenant: string
  address: string
  document: string
  phone: string
  startDate: string
  endDate: string
  articles: string[]
  articlePrices: Record<string, string>
  suit: string
  size: string
  color: string
  totalValue: string
  depositValue: string
  depositPaymentMethod: string
  notes: string
  promissoryNote: boolean
  restrictions: string
  createdAt: string
}

type ContractForm = Omit<Contract, 'id' | 'contractNumber' | 'createdAt'> & { contractNumber?: number; seller: string }
type SaleLineItem = {
  id: string
  productId: string
  productName: string
  quantity: number
  unitPrice: number
}
type Sale = {
  id: string
  seller?: string
  productId: string
  productName: string
  quantity: number
  unitPrice: number
  totalAmount?: number
  items?: SaleLineItem[]
  soldAt: string
  cashSessionId?: string
  customerDocument: string
  customer: string
  customerPhone?: string
  customerAddress?: string
  paymentMethod: string
  receiptNumber: string
  payments?: SalePayment[]
}
type SaleForm = {
  seller: string
  productId: string
  quantity: number
  unitPrice: string
  customerDocument: string
  customer: string
  customerPhone: string
  customerAddress: string
  paymentMethod: string
}

type RegisteredClient = {
  document: string
  name: string
  phone?: string
  address?: string
  updatedAt?: string
  manuallyEdited?: boolean
}

const catalog = ['Traje', 'Camisa', 'Camisa blanca', 'Camisa celeste', 'Camisa rosa', 'Pantalón solo', 'Corbata', 'Zapato', 'Cinto', 'Chaleco', 'Tirantes', 'Gemelos', 'Sujeta-corbata']
const garmentSizes = ['40', '42', '44', '46', '48', '50', '52', '54', '56', '58', '60', '62', 'Talle niño', 'Talle especial']
const emptyContract: ContractForm = {
  seller: '', tenant: '', address: '', document: '', phone: '', startDate: '', endDate: '',
  articles: [], articlePrices: {}, suit: '', size: '', color: '', totalValue: '', depositValue: '', notes: '',
  depositPaymentMethod: 'Efectivo', promissoryNote: true, restrictions: '',
}
const saleDefaultForm: SaleForm = { seller: '', productId: defaultProducts[0]?.id || '', quantity: 1, unitPrice: String(defaultProducts[0]?.price || 0), customerDocument: '', customer: '', customerPhone: '', customerAddress: '', paymentMethod: 'Efectivo' }

async function hashSalesTotalsPin(pin: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function formatTime24(value?: string) {
  if (!value) return '--:--'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '--:--' : new Intl.DateTimeFormat('es-PY', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

function formatDateTime24(value?: string) {
  if (!value) return 'Sin fecha'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Sin fecha' : new Intl.DateTimeFormat('es-PY', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [isAuthLoading, setIsAuthLoading] = useState(true)
  const [isLoggingIn, setIsLoggingIn] = useState(false)
  const [login, setLogin] = useState({ email: '', password: '' })
  const [loginError, setLoginError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [pdfError, setPdfError] = useState('')
  const [monthlyPdfError, setMonthlyPdfError] = useState('')
  const [isGeneratingMonthlyPdf, setIsGeneratingMonthlyPdf] = useState(false)
  const [businessDataStatus, setBusinessDataStatus] = useState<'loading' | 'ready' | 'error'>(firebaseEnabled ? 'loading' : 'ready')
  const [businessDataError, setBusinessDataError] = useState('')
  const [cashError, setCashError] = useState('')
  const [withdrawalError, setWithdrawalError] = useState('')
  const [receiptError, setReceiptError] = useState('')
  const [isSavingSale, setIsSavingSale] = useState(false)
  const [saleSuccess, setSaleSuccess] = useState('')
  const [salePaymentAmount, setSalePaymentAmount] = useState('')
  const [collectionSearchTerm, setCollectionSearchTerm] = useState('')
  const [collectionSale, setCollectionSale] = useState<Sale | null>(null)
  const [collectionPaymentAmount, setCollectionPaymentAmount] = useState('')
  const [collectionPaymentMethod, setCollectionPaymentMethod] = useState('Efectivo')
  const [collectionError, setCollectionError] = useState('')
  const [collectionSuccess, setCollectionSuccess] = useState('')
  const [isSavingCollection, setIsSavingCollection] = useState(false)
  const [saleClientLookupStatus, setSaleClientLookupStatus] = useState<'idle' | 'loading' | 'found' | 'not-found' | 'error'>('idle')
  const [cashDateKey, setCashDateKey] = useState(() => getLocalDateKey())
  const [dailyCashSession, setDailyCashSession] = useState<DailyCashSession | null>(null)
  const [latestClosedCashSession, setLatestClosedCashSession] = useState<DailyCashSession | null>(null)
  const [cashSessionStatus, setCashSessionStatus] = useState<'checking' | 'missing' | 'open' | 'closed' | 'error'>('checking')
  const [openingBalanceInput, setOpeningBalanceInput] = useState('')
  const [closingCashInput, setClosingCashInput] = useState('')
  const [cashWithdrawalAmount, setCashWithdrawalAmount] = useState('')
  const [cashWithdrawalReason, setCashWithdrawalReason] = useState('')
  const [isOpeningCash, setIsOpeningCash] = useState(false)
  const [isClosingCash, setIsClosingCash] = useState(false)
  const [isClosingCashDialogOpen, setIsClosingCashDialogOpen] = useState(false)
  const [isCashWithdrawalDialogOpen, setIsCashWithdrawalDialogOpen] = useState(false)
  const [isSavingCashWithdrawal, setIsSavingCashWithdrawal] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [pdfPreview, setPdfPreview] = useState<{ url: string; filename: string; kind: 'contrato' | 'recibo' | 'cierre' } | null>(null)
  const [pdfPagesReady, setPdfPagesReady] = useState(false)
  const [newArticle, setNewArticle] = useState('')
  const [printedContractNumber, setPrintedContractNumber] = useState<number | null>(null)
  const [view, setViewState] = useState<'home' | 'form' | 'review' | 'history' | 'cash' | 'sales' | 'salesTotals' | 'collections' | 'clients'>('home')
  const [isPageLoading, setIsPageLoading] = useState(false)
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<ContractForm>(emptyContract)
  const clientLookupSequence = useRef(0)
  const saleClientLookupSequence = useRef(0)
  const saleSubmissionLock = useRef(false)
  const collectionSubmissionLock = useRef(false)
  const autoFilledClient = useRef<{ document: string; tenant: string; address: string; phone: string } | null>(null)
  const [clientLookupStatus, setClientLookupStatus] = useState<'idle' | 'loading' | 'found' | 'not-found' | 'error'>('idle')
  const [activeContractNumber, setActiveContractNumber] = useState(() => Number(localStorage.getItem('sastreria-next-contract-number') || '1'))
  const [contractNumber, setContractNumber] = useState(() => Number(localStorage.getItem('sastreria-next-contract-number') || '1'))
  const [contracts, setContracts] = useState<Contract[]>(() => {
    try { return JSON.parse(localStorage.getItem('sastreria-contracts') || '[]') } catch { return [] }
  })
  const [searchTerm, setSearchTerm] = useState('')
  const [clientSearchTerm, setClientSearchTerm] = useState('')
  const [editingClient, setEditingClient] = useState<{ originalDocument: string; document: string; name: string; phone: string; address: string } | null>(null)
  const [clientEditError, setClientEditError] = useState('')
  const [isSavingClient, setIsSavingClient] = useState(false)
  const [firebaseClients, setFirebaseClients] = useState<RegisteredClient[]>(() => {
    try { return JSON.parse(localStorage.getItem('sastreria-clientes') || '[]') } catch { return [] }
  })
  const products: SaleProduct[] = defaultProducts
  const [sales, setSales] = useState<Sale[]>(() => {
    try { return JSON.parse(localStorage.getItem('sastreria-sales') || '[]') } catch { return [] }
  })
  const [saleForm, setSaleForm] = useState<SaleForm>(saleDefaultForm)
  const [saleCart, setSaleCart] = useState<SaleLineItem[]>([])
  const [salesTotalsMonth, setSalesTotalsMonth] = useState(() => getLocalDateKey().slice(0, 7))
  const [salesTotalsSellerFilter, setSalesTotalsSellerFilter] = useState('Todos')
  const [salesTotalsAccessStatus, setSalesTotalsAccessStatus] = useState<'closed' | 'loading' | 'setup' | 'locked' | 'unlocked' | 'error'>('closed')
  const [salesTotalsPinHash, setSalesTotalsPinHash] = useState<string | null>(null)
  const [salesTotalsPin, setSalesTotalsPin] = useState('')
  const [salesTotalsPinConfirmation, setSalesTotalsPinConfirmation] = useState('')
  const [salesTotalsPinError, setSalesTotalsPinError] = useState('')
  const [isChangingSalesTotalsPin, setIsChangingSalesTotalsPin] = useState(false)
  const saleCartTotal = saleCart.reduce((total, item) => total + item.quantity * item.unitPrice, 0)

  useEffect(() => {
    const preventNumberWheelChange = (event: WheelEvent) => {
      const target = event.target
      if (target instanceof HTMLInputElement && target.type === 'number' && target === document.activeElement) {
        event.preventDefault()
      }
    }

    document.addEventListener('wheel', preventNumberWheelChange, { passive: false })
    return () => document.removeEventListener('wheel', preventNumberWheelChange)
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => setCashDateKey(getLocalDateKey()), 60_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => observeAuthentication(
    (authenticated) => {
      setIsAuthenticated(authenticated)
      setIsAuthLoading(false)
      if (!authenticated) {
        setSalesTotalsAccessStatus('closed')
        setSalesTotalsPin('')
        setSalesTotalsPinConfirmation('')
      }
    },
    (error) => {
      setIsAuthenticated(false)
      setIsAuthLoading(false)
      setLoginError(error.message)
    },
  ), [])

  useEffect(() => {
    if (!isAuthenticated) return
    let cancelled = false
    setCashSessionStatus('checking')
    void loadCashSessionsForDisplay(cashDateKey).then(({ session, latestClosed, warning }) => {
      if (cancelled) return
      setLatestClosedCashSession(latestClosed)
      setDailyCashSession(session)
      setCashSessionStatus(session?.status || 'missing')
      setCashError(warning)
    }).catch((error) => {
      if (cancelled) return
      setCashSessionStatus('error')
      setCashError(error instanceof Error ? error.message : 'No se pudo consultar la caja en Firebase.')
    })
    return () => { cancelled = true }
  }, [isAuthenticated, cashDateKey])

  useEffect(() => {
    if (!isAuthenticated || !firebaseEnabled) return
    let cancelled = false
    setBusinessDataStatus('loading')
    void loadBusinessData(products, sales, contracts).then((data) => {
      if (cancelled) return
      setSales(data.sales as Sale[])
      setContracts(data.contracts as Contract[])
      setFirebaseClients(data.clients as RegisteredClient[])
      localStorage.setItem('sastreria-sales', JSON.stringify(data.sales))
      localStorage.setItem('sastreria-contracts', JSON.stringify(data.contracts))
      localStorage.setItem('sastreria-clientes', JSON.stringify(data.clients))
      const nextNumber = Math.max(data.nextContractNumber, Number(localStorage.getItem('sastreria-next-contract-number')) || 1)
      setContractNumber(nextNumber)
      setActiveContractNumber(nextNumber)
      localStorage.setItem('sastreria-next-contract-number', String(nextNumber))
      setBusinessDataError('')
      setBusinessDataStatus('ready')
    }).catch((error) => {
      if (!cancelled) {
        setBusinessDataStatus('error')
        setBusinessDataError(error instanceof Error ? error.message : 'No se pudieron cargar los datos de Firebase.')
      }
    })
    return () => { cancelled = true }
  }, [isAuthenticated])

  const contractSummary = useMemo(() => summarizeContracts(contracts), [contracts])
  const filteredContracts = useMemo(() => filterContracts(contracts, searchTerm), [contracts, searchTerm])

  const registeredClients = useMemo(() => {
    const clientsByDocument = new Map<string, RegisteredClient>()
    const addRegisteredClient = (client: Partial<RegisteredClient>) => {
      const document = String(client.document || '').trim()
      if (!document) return
      const previous = clientsByDocument.get(document)
      clientsByDocument.set(document, {
        ...previous,
        ...client,
        document,
        name: client.name?.trim() || previous?.name || 'Cliente sin nombre',
        phone: client.phone || previous?.phone || '',
        address: client.address || previous?.address || '',
      })
    }

    firebaseClients.forEach(addRegisteredClient)
    contracts.forEach((contract) => addRegisteredClient({ document: contract.document, name: contract.tenant, phone: contract.phone, address: contract.address, updatedAt: contract.createdAt }))
    sales.forEach((sale) => addRegisteredClient({ document: sale.customerDocument, name: sale.customer, phone: sale.customerPhone, address: sale.customerAddress, updatedAt: sale.soldAt }))
    firebaseClients.filter((client) => client.manuallyEdited).forEach((client) => {
      const document = String(client.document || '').trim()
      const previous = clientsByDocument.get(document)
      if (document) clientsByDocument.set(document, { ...previous, ...client, document, name: client.name?.trim() || previous?.name || 'Cliente sin nombre', phone: client.phone || '', address: client.address || '' })
    })

    return [...clientsByDocument.values()].sort((first, second) => first.name.localeCompare(second.name, 'es'))
  }, [firebaseClients, contracts, sales])

  const normalizedClientSearch = clientSearchTerm.trim().toLocaleLowerCase('es')
  const filteredClients = useMemo(() => registeredClients.filter((client) => `${client.name} ${client.document} ${client.phone || ''} ${client.address || ''}`.toLocaleLowerCase('es').includes(normalizedClientSearch)), [registeredClients, normalizedClientSearch])
  const normalizedCollectionSearch = collectionSearchTerm.trim().toLocaleLowerCase('es')
  const filteredOutstandingSales = useMemo(() => sales.filter((sale) => {
    if (getSaleBalance(sale) <= 0) return false
    const paymentReceipts = (sale.payments || []).map((payment) => payment.receiptNumber || '').join(' ')
    const searchText = `${sale.receiptNumber || ''} ${paymentReceipts} ${sale.id} ${sale.customer} ${sale.customerDocument} ${getSaleDescription(sale)}`.toLocaleLowerCase('es')
    return searchText.includes(normalizedCollectionSearch)
  }), [sales, normalizedCollectionSearch])
  const salesTotalsSummary = useMemo(() => buildMonthlySellerSummary(sales, contracts, salesTotalsMonth), [sales, contracts, salesTotalsMonth])
  const filteredMonthlyEntries = useMemo(() => salesTotalsSummary.entries.filter((entry) => (
    salesTotalsSellerFilter === 'Todos'
    || entry.seller === salesTotalsSellerFilter
  )), [salesTotalsSellerFilter, salesTotalsSummary.entries])
  const cashReconciliation = useMemo(() => buildCashReconciliation(sales, contracts, dailyCashSession?.dateKey || cashDateKey, dailyCashSession?.id, dailyCashSession?.sessionNumber), [sales, contracts, cashDateKey, dailyCashSession?.dateKey, dailyCashSession?.id, dailyCashSession?.sessionNumber])
  const cashWithdrawals = dailyCashSession?.withdrawals || []
  const totalCashWithdrawals = useMemo(() => cashWithdrawals.reduce((total, withdrawal) => total + Number(withdrawal.amount || 0), 0), [cashWithdrawals])
  const cashCloseSummary = buildCashCloseSummary(dailyCashSession?.openingBalance || 0, cashReconciliation.totalsByMethod.Efectivo, parseAmount(closingCashInput), totalCashWithdrawals)
  const expectedCash = cashCloseSummary.expectedCash
  const cashAvailableForWithdrawal = Math.max(0, (dailyCashSession?.openingBalance || 0) + cashReconciliation.totalsByMethod.Efectivo - totalCashWithdrawals)
  const dateLabel = new Intl.DateTimeFormat('es-PY', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(`${cashDateKey}T12:00:00`))

  const navigationTimer = useRef<number | null>(null)

  const navigateTo = (nextView: typeof view) => {
    if (nextView === view || isPageLoading) return
    if (nextView !== 'salesTotals') {
      setSalesTotalsAccessStatus('closed')
      setSalesTotalsPin('')
      setSalesTotalsPinConfirmation('')
    }
    if (navigationTimer.current) window.clearTimeout(navigationTimer.current)
    setIsPageLoading(true)
    navigationTimer.current = window.setTimeout(() => {
      setViewState(nextView)
      setIsPageLoading(false)
    }, 200)
  }
  const setView = navigateTo

  const openSalesTotals = async () => {
    setSalesTotalsAccessStatus('loading')
    setSalesTotalsPinError('')
    setSalesTotalsPin('')
    setSalesTotalsPinConfirmation('')
    setIsChangingSalesTotalsPin(false)
    try {
      const pinHash = await loadSalesTotalsPinHash()
      setSalesTotalsPinHash(pinHash)
      setSalesTotalsAccessStatus(pinHash ? 'locked' : 'setup')
    } catch (error) {
      setSalesTotalsAccessStatus('error')
      setSalesTotalsPinError(error instanceof Error ? error.message : 'No se pudo consultar la configuración del código.')
    }
    navigateTo('salesTotals')
  }

  const handleSalesTotalsPinSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSalesTotalsPinError('')
    if (!/^\d{4,8}$/.test(salesTotalsPin)) {
      setSalesTotalsPinError('El código debe tener entre 4 y 8 números.')
      return
    }

    try {
      const pinHash = await hashSalesTotalsPin(salesTotalsPin)
      if (salesTotalsAccessStatus === 'setup') {
        if (salesTotalsPin !== salesTotalsPinConfirmation) {
          setSalesTotalsPinError('Los códigos no coinciden.')
          return
        }
        await saveSalesTotalsPinHash(pinHash)
        setSalesTotalsPinHash(pinHash)
        setSalesTotalsAccessStatus('unlocked')
        setIsChangingSalesTotalsPin(false)
        setSalesTotalsPin('')
        setSalesTotalsPinConfirmation('')
        return
      }

      if (pinHash !== salesTotalsPinHash) {
        setSalesTotalsPinError('El código no es correcto.')
        setSalesTotalsPin('')
        return
      }
      setSalesTotalsAccessStatus('unlocked')
      setSalesTotalsPin('')
    } catch (error) {
      setSalesTotalsPinError(error instanceof Error ? error.message : 'No se pudo guardar o verificar el código.')
    }
  }

  useEffect(() => {
    return () => {
      if (navigationTimer.current) window.clearTimeout(navigationTimer.current)
    }
  }, [])

  const update = <K extends keyof ContractForm>(field: K, value: ContractForm[K]) => setForm((current) => ({ ...current, [field]: value }))
  const updateDocument = (value: string) => {
    clientLookupSequence.current += 1
    const previousClient = autoFilledClient.current
    autoFilledClient.current = null
    setClientLookupStatus('idle')
    setForm((current) => ({
      ...current,
      document: value,
      tenant: previousClient?.document === current.document.trim() && current.tenant === previousClient.tenant ? '' : current.tenant,
      address: previousClient?.document === current.document.trim() && current.address === previousClient.address ? '' : current.address,
      phone: previousClient?.document === current.document.trim() && current.phone === previousClient.phone ? '' : current.phone,
    }))
  }
  const lookupClient = async () => {
    const document = form.document.trim()
    if (!document || !firebaseEnabled) return

    const request = ++clientLookupSequence.current
    const currentValues = { tenant: form.tenant, address: form.address, phone: form.phone }
    setClientLookupStatus('loading')

    try {
      const client = await findClientByDocument(document)
      if (request !== clientLookupSequence.current) return
      if (!client) {
        setClientLookupStatus('not-found')
        return
      }

      const name = client.name.toLocaleUpperCase('es')
      autoFilledClient.current = { document, tenant: name, address: client.address, phone: client.phone }
      setForm((current) => request !== clientLookupSequence.current ? current : ({
        ...current,
        tenant: current.tenant === currentValues.tenant ? name : current.tenant,
        address: current.address === currentValues.address ? client.address : current.address,
        phone: current.phone === currentValues.phone ? client.phone : current.phone,
      }))
      setClientLookupStatus('found')
    } catch {
      if (request === clientLookupSequence.current) setClientLookupStatus('error')
    }
  }
  const lookupSaleClient = async () => {
    const document = saleForm.customerDocument.trim()
    if (!document) return
    const request = ++saleClientLookupSequence.current
    if (!firebaseEnabled) {
      const client = registeredClients.find((item) => item.document === document)
      if (!client) {
        setSaleClientLookupStatus('not-found')
        return
      }
      setSaleForm((current) => current.customerDocument.trim() === document ? { ...current, customer: client.name.toLocaleUpperCase('es'), customerPhone: client.phone || '', customerAddress: client.address || '' } : current)
      setSaleClientLookupStatus('found')
      return
    }

    setSaleClientLookupStatus('loading')
    try {
      const client = await findClientByDocument(document)
      if (request !== saleClientLookupSequence.current) return
      if (!client?.name) {
        setSaleClientLookupStatus('not-found')
        return
      }
      setSaleForm((current) => current.customerDocument.trim() === document ? { ...current, customer: client.name.toLocaleUpperCase('es'), customerPhone: client.phone, customerAddress: client.address } : current)
      setSaleClientLookupStatus('found')
    } catch {
      if (request === saleClientLookupSequence.current) setSaleClientLookupStatus('error')
    }
  }
  const handleOpenCash = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCashError('')
    setIsOpeningCash(true)
    try {
      const session = await openDailyCashSession(cashDateKey, parseAmount(openingBalanceInput))
      setDailyCashSession(session)
      setCashSessionStatus(session.status)
      setOpeningBalanceInput('')
    } catch (error) {
      setCashError(error instanceof Error ? error.message : 'No se pudo abrir la caja.')
    } finally {
      setIsOpeningCash(false)
    }
  }
  const handleCashWithdrawalSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!dailyCashSession || cashSessionStatus !== 'open') return
    const amount = parseAmount(cashWithdrawalAmount)
    const reason = cashWithdrawalReason.trim()
    if (amount <= 0) {
      setWithdrawalError('Ingresa un monto mayor a cero.')
      return
    }
    if (!reason) {
      setWithdrawalError('Escribe el motivo del retiro.')
      return
    }
    if (amount > cashAvailableForWithdrawal) {
      setWithdrawalError(`El retiro supera el efectivo disponible (${guarani(cashAvailableForWithdrawal)}).`)
      return
    }

    setWithdrawalError('')
    setIsSavingCashWithdrawal(true)
    const withdrawal: CashWithdrawal = {
      id: crypto.randomUUID(),
      amount,
      reason,
      withdrawnAt: new Date().toISOString(),
    }
    try {
      const session = await recordCashWithdrawal(dailyCashSession, withdrawal)
      setDailyCashSession(session)
      setCashWithdrawalAmount('')
      setCashWithdrawalReason('')
      setIsCashWithdrawalDialogOpen(false)
    } catch (error) {
      setWithdrawalError(error instanceof Error ? error.message : 'No se pudo registrar el retiro.')
    } finally {
      setIsSavingCashWithdrawal(false)
    }
  }
  const downloadCashReport = async (session: DailyCashSession) => {
    if (businessDataStatus !== 'ready') throw new Error('Espera a que termine la sincronización de los datos antes de generar el cierre.')
    const cashReconciliation = buildCashReconciliation(sales, contracts, session.dateKey, session.id, session.sessionNumber)
    if ((session.totalIncome !== undefined && session.totalIncome !== cashReconciliation.totalAmount)
      || (session.totalsByMethod && paymentMethods.some((method) => session.totalsByMethod?.[method] !== cashReconciliation.totalsByMethod[method]))) {
      throw new Error('Los movimientos disponibles no coinciden con los totales guardados al cerrar la caja. No se generó el PDF para evitar un informe incorrecto.')
    }
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF({ format: 'a4', unit: 'mm' })
    const left = 14
    const right = 196
    const width = right - left
    const gold = [214, 173, 104] as const
    const ink = [35, 29, 25] as const
    const muted = [112, 103, 93] as const
    let y = 0

    const drawBrandHeader = (continued = false) => {
      pdf.setFillColor(...ink)
      pdf.roundedRect(left, 12, width, 34, 2, 2, 'F')
      pdf.setFillColor(...gold)
      pdf.roundedRect(left + 7, 18, 22, 22, 1.5, 1.5, 'F')
      pdf.setTextColor(...ink)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(12)
      pdf.text('SV', left + 18, 31.5, { align: 'center' })
      pdf.setTextColor(248, 239, 222)
      pdf.setFontSize(15)
      pdf.text('SASTRERÍA VLADIMIR', left + 36, 24)
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(222, 210, 193)
      pdf.setFontSize(8)
      pdf.text(`CAJA N° ${session.sessionNumber} · ${continued ? 'CONTINUACIÓN' : 'CIERRE'}`, left + 36, 31)
      pdf.setTextColor(...gold)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      const reportDate = new Intl.DateTimeFormat('es-PY', { day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(session.closedAt || session.openedAt))
      pdf.text(reportDate.toUpperCase(), right - 7, 37, { align: 'right' })
      pdf.setFontSize(6.5)
      pdf.text(`APERTURA ${formatTime24(session.openedAt)} · CIERRE ${formatTime24(session.closedAt)}`, left + 36, 39)
      pdf.setTextColor(...ink)
    }

    const drawTableHeader = (top: number) => {
      pdf.setFillColor(...ink)
      pdf.roundedRect(left, top, width, 9, 1, 1, 'F')
      pdf.setTextColor(255, 255, 255)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(7.5)
      pdf.text('HORA', left + 3, top + 5.8)
      pdf.text('CLIENTE / CI', left + 22, top + 5.8)
      pdf.text('TIPO', left + 55, top + 5.8)
      pdf.text('CONCEPTO / REF.', left + 78, top + 5.8)
      pdf.text('PAGO', left + 119, top + 5.8)
      pdf.text('IMPORTE', right - 3, top + 5.8, { align: 'right' })
      pdf.setTextColor(...ink)
    }

    drawBrandHeader()
    y = 56
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.text('RESUMEN DE CAJA', left, y)

    const summaryCards = [
      ['FONDO INICIAL', guarani(session.openingBalance)],
      ['INGRESOS DE CAJA', guarani(cashReconciliation.totalAmount)],
      ['RETIROS DE CAJA', guarani(session.totalCashWithdrawals ?? (session.withdrawals || []).reduce((total, withdrawal) => total + Number(withdrawal.amount || 0), 0))],
      ['EFECTIVO ESPERADO', guarani(session.expectedCash || 0)],
      ['EFECTIVO CONTADO', guarani(session.countedCash || 0)],
    ]
    const cardGap = 3
    const cardWidth = (width - cardGap * (summaryCards.length - 1)) / summaryCards.length
    summaryCards.forEach(([label, value], index) => {
      const x = left + index * (cardWidth + cardGap)
      pdf.setFillColor(247, 243, 235)
      pdf.setDrawColor(226, 216, 201)
      pdf.roundedRect(x, 60, cardWidth, 20, 1.2, 1.2, 'FD')
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(...muted)
      pdf.setFontSize(6.5)
      pdf.text(label, x + 3, 66)
      pdf.setFont('helvetica', 'bold')
      pdf.setTextColor(...ink)
      pdf.setFontSize(8.5)
      pdf.text(value, x + 3, 74)
    })

    pdf.setFillColor(248, 239, 222)
    pdf.roundedRect(left, 83, width, 10, 1, 1, 'F')
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.setTextColor(...muted)
    pdf.text('DIFERENCIA DE EFECTIVO', left + 4, 89.5)
    pdf.setTextColor(...ink)
    pdf.text(formatGuaraniDifference(session.cashDifference || 0), right - 4, 89.5, { align: 'right' })

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.setTextColor(...ink)
    pdf.text('TOTALES POR MEDIO DE PAGO', left, 103)
    const methodGap = 3
    const methodWidth = (width - methodGap * 3) / 4
    paymentMethods.forEach((method, index) => {
      const x = left + index * (methodWidth + methodGap)
      pdf.setFillColor(255, 255, 255)
      pdf.setDrawColor(226, 216, 201)
      pdf.roundedRect(x, 107, methodWidth, 18, 1.2, 1.2, 'FD')
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(...muted)
      pdf.setFontSize(6.8)
      pdf.text(method.toUpperCase(), x + 3, 113)
      pdf.setFont('helvetica', 'bold')
      pdf.setTextColor(...ink)
      pdf.setFontSize(8.5)
      pdf.text(guarani(cashReconciliation.totalsByMethod[method]), x + 3, 120)
    })

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.setTextColor(...ink)
    pdf.text('MOVIMIENTOS DEL DÍA', left, 136)
    drawTableHeader(140)
    y = 153

    if (cashReconciliation.entries.length === 0) {
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(...muted)
      pdf.setFontSize(9)
      pdf.text('No se registraron movimientos en esta fecha.', left + 3, y)
    }

    cashReconciliation.entries.forEach((entry, index) => {
      const time = formatTime24(entry.paidAt)
      const customerLines = pdf.splitTextToSize(entry.customer || 'Venta directa', 31)
      const documentLines = pdf.splitTextToSize(`CI ${entry.customerDocument || 'N/D'}`, 31)
      const typeLines = pdf.splitTextToSize(entry.movementType || 'MOVIMIENTO', 18)
      const conceptLines = pdf.splitTextToSize(entry.concept || 'Movimiento', 36)
      const referenceLines = pdf.splitTextToSize(entry.reference || 'Sin referencia', 36)
      const methodLines = pdf.splitTextToSize(entry.paymentMethod, 24)
      const detailLines = [...conceptLines, ...referenceLines]
      const contentLines = Math.max(customerLines.length + documentLines.length, typeLines.length, detailLines.length, methodLines.length, 1)
      const rowHeight = Math.max(12, contentLines * 3.5 + 5)

      if (y + rowHeight > 278) {
        pdf.addPage()
        drawBrandHeader(true)
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(9)
        pdf.setTextColor(...ink)
        pdf.text('MOVIMIENTOS DEL DÍA · CONTINUACIÓN', left, 56)
        drawTableHeader(60)
        y = 73
      }

      if (index % 2 === 0) pdf.setFillColor(250, 248, 244)
      else pdf.setFillColor(255, 255, 255)
      pdf.rect(left, y - 4, width, rowHeight, 'F')
      pdf.setDrawColor(231, 225, 216)
      pdf.line(left, y + rowHeight - 4, right, y + rowHeight - 4)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(...ink)
      pdf.text(time, left + 3, y + 2)
      pdf.setFont('helvetica', 'bold')
      pdf.text(customerLines, left + 22, y + 1)
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(...muted)
      pdf.setFontSize(7)
      pdf.text(documentLines, left + 22, y + 1 + customerLines.length * 3.5)
      pdf.setFont('helvetica', 'bold')
      pdf.setTextColor(...gold)
      pdf.setFontSize(7)
      pdf.text(typeLines, left + 55, y + 1)
      pdf.setTextColor(...ink)
      pdf.setFontSize(7.5)
      pdf.text(conceptLines, left + 78, y + 1)
      pdf.setTextColor(...muted)
      pdf.setFontSize(7)
      pdf.text(referenceLines, left + 78, y + 1 + conceptLines.length * 3.5)
      pdf.setTextColor(...ink)
      pdf.setFontSize(7)
      pdf.text(methodLines, left + 119, y + 1)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(8)
      pdf.text(guarani(entry.amount), right - 3, y + 2, { align: 'right' })
      y += rowHeight
    })

    const withdrawals = session.withdrawals || []
    if (withdrawals.length > 0) {
      if (y + 14 > 278) {
        pdf.addPage()
        drawBrandHeader(true)
        y = 56
      }
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(10)
      pdf.setTextColor(...ink)
      pdf.text('RETIROS DE CAJA', left, y + 8)
      y += 15

      withdrawals.forEach((withdrawal, index) => {
        const reasonLines = pdf.splitTextToSize(withdrawal.reason, width - 54)
        const rowHeight = Math.max(11, reasonLines.length * 3.5 + 5)
        if (y + rowHeight > 278) {
          pdf.addPage()
          drawBrandHeader(true)
          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(9)
          pdf.setTextColor(...ink)
          pdf.text('RETIROS DE CAJA · CONTINUACIÓN', left, 56)
          y = 64
        }

        pdf.setFillColor(index % 2 === 0 ? 250 : 255, index % 2 === 0 ? 248 : 255, index % 2 === 0 ? 244 : 255)
        pdf.rect(left, y - 4, width, rowHeight, 'F')
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(...muted)
        pdf.text(formatTime24(withdrawal.withdrawnAt), left + 3, y + 2)
        pdf.setTextColor(...ink)
        pdf.text(reasonLines, left + 25, y + 1)
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(8)
        pdf.text(`-${guarani(withdrawal.amount)}`, right - 3, y + 2, { align: 'right' })
        y += rowHeight
      })
    }

    const pageCount = pdf.getNumberOfPages()
    for (let page = 1; page <= pageCount; page += 1) {
      pdf.setPage(page)
      pdf.setDrawColor(...gold)
      pdf.setLineWidth(0.4)
      pdf.line(left, 285, right, 285)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(7)
      pdf.setTextColor(...muted)
      pdf.text('SASTRERÍA VLADIMIR · CONTROL DIARIO DE CAJA', left, 290)
      pdf.text(`PÁGINA ${page} DE ${pageCount}`, right, 290, { align: 'right' })
    }

    openPdfPreview(pdf.output('blob'), `cierre-caja-${getLocalDateKey(session.closedAt || session.openedAt)}-caja-${session.sessionNumber}.pdf`, 'cierre')
  }
  const downloadMonthlySalesReport = async () => {
    setMonthlyPdfError('')
    setIsGeneratingMonthlyPdf(true)
    try {
      const { jsPDF } = await import('jspdf')
      const pdf = new jsPDF({ format: 'a4', unit: 'mm' })
      const left = 14
      const right = 196
      const width = right - left
      const gold = [214, 173, 104] as const
      const ink = [35, 29, 25] as const
      const muted = [112, 103, 93] as const
      const monthLabel = new Intl.DateTimeFormat('es-PY', { month: 'long', year: 'numeric' })
        .format(new Date(`${salesTotalsMonth}-01T12:00:00`)).toUpperCase()
      let y = 0

      const drawBrandHeader = (continued = false) => {
        pdf.setFillColor(...ink)
        pdf.roundedRect(left, 12, width, 34, 2, 2, 'F')
        pdf.setFillColor(...gold)
        pdf.roundedRect(left + 7, 18, 22, 22, 1.5, 1.5, 'F')
        pdf.setTextColor(...ink)
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(12)
        pdf.text('SV', left + 18, 31.5, { align: 'center' })
        pdf.setTextColor(248, 239, 222)
        pdf.setFontSize(13)
        pdf.text('SASTRERÍA VLADIMIR', left + 36, 24)
        pdf.setFontSize(8)
        pdf.text(`RESUMEN MENSUAL · ${continued ? 'CONTINUACIÓN' : 'VENTAS Y CONTRATOS'}`, left + 36, 32)
        pdf.setTextColor(...gold)
        pdf.setFontSize(8)
        pdf.text(monthLabel, right - 7, 39, { align: 'right' })
        pdf.setTextColor(...ink)
      }

      const addNextPage = (section?: string) => {
        pdf.addPage()
        drawBrandHeader(true)
        y = 55
        if (section) {
          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(9)
          pdf.setTextColor(...ink)
          pdf.text(section, left, y)
          y += 7
        }
      }

      const drawDailyTableHeader = () => {
        pdf.setFillColor(...ink)
        pdf.rect(left, y, width, 8, 'F')
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(6)
        pdf.setTextColor(255, 255, 255)
        pdf.text('FECHA', left + 3, y + 5.3)
        pdf.text('# VENTAS', left + 58, y + 5.3, { align: 'right' })
        pdf.text('IMP. VENTAS', left + 94, y + 5.3, { align: 'right' })
        pdf.text('# CONTRATOS', left + 122, y + 5.3, { align: 'right' })
        pdf.text('IMP. CONTRATOS', left + 158, y + 5.3, { align: 'right' })
        pdf.text('TOTAL', right - 3, y + 5.3, { align: 'right' })
        pdf.setTextColor(...ink)
        y += 8
      }

      drawBrandHeader()
      y = 53
      const salesAmount = salesTotalsSummary.dailyTotals.reduce((total, day) => total + day.salesTotal, 0)
      const contractsAmount = salesTotalsSummary.dailyTotals.reduce((total, day) => total + day.contractsTotal, 0)
      const summaryCards = [
        ['VENTAS', `${salesTotalsSummary.totalSales} · ${guarani(salesAmount)}`],
        ['CONTRATOS', `${salesTotalsSummary.totalContracts} · ${guarani(contractsAmount)}`],
        ['TOTAL DEL MES', guarani(salesTotalsSummary.totalRevenue)],
      ]
      const cardGap = 3
      const cardWidth = (width - cardGap * 2) / 3
      summaryCards.forEach(([label, value], index) => {
        const x = left + index * (cardWidth + cardGap)
        pdf.setFillColor(247, 243, 235)
        pdf.setDrawColor(226, 216, 201)
        pdf.roundedRect(x, y, cardWidth, 20, 1.2, 1.2, 'FD')
        pdf.setFont('helvetica', 'normal')
        pdf.setTextColor(...muted)
        pdf.setFontSize(6.5)
        pdf.text(label, x + 3, y + 6)
        pdf.setFont('helvetica', 'bold')
        pdf.setTextColor(...ink)
        pdf.setFontSize(8)
        pdf.text(value, x + 3, y + 14)
      })
      y += 28

      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      pdf.text('TOTALES POR VENDEDOR', left, y)
      y += 4
      pdf.setFillColor(...ink)
      pdf.rect(left, y, width, 8, 'F')
      pdf.setFontSize(6.5)
      pdf.setTextColor(255, 255, 255)
      pdf.text('VENDEDOR', left + 3, y + 5.3)
      pdf.text('IMPORTE DE VENTAS', left + 112, y + 5.3, { align: 'right' })
      pdf.text('IMPORTE DE CONTRATOS', left + 157, y + 5.3, { align: 'right' })
      pdf.text('TOTAL', right - 3, y + 5.3, { align: 'right' })
      pdf.setTextColor(...ink)
      y += 8

      Object.entries(salesTotalsSummary.totalsBySeller).forEach(([seller, sellerSummary], index) => {
        if (y + 10 > 278) addNextPage('TOTALES POR VENDEDOR · CONTINUACIÓN')
        pdf.setFillColor(index % 2 === 0 ? 250 : 255, index % 2 === 0 ? 248 : 255, index % 2 === 0 ? 244 : 255)
        pdf.rect(left, y, width, 10, 'F')
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(7)
        pdf.text(seller, left + 3, y + 4)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(6)
        pdf.setTextColor(...muted)
        pdf.text(`${sellerSummary.salesCount} ventas · ${sellerSummary.contractsCount} contratos`, left + 3, y + 8)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(...ink)
        pdf.text(guarani(sellerSummary.salesTotal), left + 112, y + 6.5, { align: 'right' })
        pdf.text(guarani(sellerSummary.contractsTotal), left + 157, y + 6.5, { align: 'right' })
        pdf.setFont('helvetica', 'bold')
        pdf.text(guarani(sellerSummary.total), right - 3, y + 6.5, { align: 'right' })
        y += 10
      })

      y += 8
      if (y + 18 > 278) addNextPage('RESUMEN POR DÍA')
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      pdf.setTextColor(...ink)
      pdf.text('RESUMEN POR DÍA', left, y)
      y += 4
      drawDailyTableHeader()
      salesTotalsSummary.dailyTotals.forEach((day, index) => {
        if (y + 7.5 > 278) {
          addNextPage('RESUMEN POR DÍA · CONTINUACIÓN')
          drawDailyTableHeader()
        }
        pdf.setFillColor(index % 2 === 0 ? 250 : 255, index % 2 === 0 ? 248 : 255, index % 2 === 0 ? 244 : 255)
        pdf.rect(left, y, width, 7.5, 'F')
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(6.5)
        pdf.text(isoToDisplayDate(day.dateKey), left + 3, y + 5)
        pdf.text(String(day.salesCount), left + 58, y + 5, { align: 'right' })
        pdf.text(guarani(day.salesTotal), left + 94, y + 5, { align: 'right' })
        pdf.text(String(day.contractsCount), left + 122, y + 5, { align: 'right' })
        pdf.text(guarani(day.contractsTotal), left + 158, y + 5, { align: 'right' })
        pdf.setFont('helvetica', 'bold')
        pdf.text(guarani(day.total), right - 3, y + 5, { align: 'right' })
        y += 7.5
      })

      y += 10
      if (y + 10 > 278) addNextPage('DETALLE DE OPERACIONES')
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(9)
      pdf.setTextColor(...ink)
      pdf.text('DETALLE DE OPERACIONES', left, y)
      y += 7

      for (const day of salesTotalsSummary.dailyTotals) {
        const entries = salesTotalsSummary.entries.filter((entry) => getLocalDateKey(entry.occurredAt) === day.dateKey)
        if (y + 11 > 278) addNextPage('DETALLE DE OPERACIONES · CONTINUACIÓN')
        pdf.setFillColor(248, 239, 222)
        pdf.roundedRect(left, y, width, 8, 1, 1, 'F')
        pdf.setFont('helvetica', 'bold')
        pdf.setFontSize(7)
        pdf.setTextColor(...ink)
        pdf.text(`${isoToDisplayDate(day.dateKey)} · ${day.salesCount} ventas · ${day.contractsCount} contratos`, left + 3, y + 5.4)
        pdf.text(guarani(day.total), right - 3, y + 5.4, { align: 'right' })
        y += 9

        for (const entry of entries) {
          const detailLines = pdf.splitTextToSize(`${entry.customer || 'Sin cliente'} · ${entry.reference} · ${entry.description}`, width - 48)
          const rowHeight = Math.max(10, detailLines.length * 3.2 + 5)
          if (y + rowHeight > 278) {
            addNextPage(`DETALLE DE OPERACIONES · ${isoToDisplayDate(day.dateKey)}`)
            pdf.setFillColor(248, 239, 222)
            pdf.roundedRect(left, y, width, 8, 1, 1, 'F')
            pdf.setFont('helvetica', 'bold')
            pdf.setFontSize(7)
            pdf.setTextColor(...ink)
            pdf.text(`${isoToDisplayDate(day.dateKey)} · CONTINUACIÓN`, left + 3, y + 5.4)
            y += 9
          }
          pdf.setFont('helvetica', 'bold')
          pdf.setFontSize(7)
          pdf.setTextColor(...ink)
          pdf.text(`${entry.kind.toUpperCase()} · ${entry.seller}`, left + 3, y + 2.5)
          pdf.text(guarani(entry.amount), right - 3, y + 2.5, { align: 'right' })
          pdf.setFont('helvetica', 'normal')
          pdf.setFontSize(6.5)
          pdf.setTextColor(...muted)
          pdf.text(detailLines, left + 3, y + 6)
          pdf.setDrawColor(231, 225, 216)
          pdf.line(left, y + rowHeight, right, y + rowHeight)
          y += rowHeight
        }
      }

      const pageCount = pdf.getNumberOfPages()
      for (let page = 1; page <= pageCount; page += 1) {
        pdf.setPage(page)
        pdf.setDrawColor(...gold)
        pdf.setLineWidth(0.4)
        pdf.line(left, 285, right, 285)
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(7)
        pdf.setTextColor(...muted)
        pdf.text('SASTRERÍA VLADIMIR · VENTAS Y CONTRATOS', left, 290)
        pdf.text(`PÁGINA ${page} DE ${pageCount}`, right, 290, { align: 'right' })
      }

      pdf.save(`resumen-ventas-${salesTotalsMonth}.pdf`)
    } catch (error) {
      setMonthlyPdfError(error instanceof Error ? error.message : 'No se pudo generar el resumen mensual en PDF.')
    } finally {
      setIsGeneratingMonthlyPdf(false)
    }
  }
  const handleCloseCash = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!dailyCashSession || cashSessionStatus !== 'open') return
    setCashError('')
    setIsClosingCash(true)
    const sessionData = {
      countedCash: cashCloseSummary.countedCash,
      expectedCash: cashCloseSummary.expectedCash,
      cashDifference: cashCloseSummary.cashDifference,
      totalsByMethod: cashReconciliation.totalsByMethod,
      totalIncome: cashReconciliation.totalAmount,
      totalCashWithdrawals,
    }
    try {
      const session = await closeDailyCashSession(dailyCashSession, sessionData)
      setDailyCashSession(session)
      setLatestClosedCashSession(session)
      setCashSessionStatus('closed')
      setIsClosingCashDialogOpen(false)
      setClosingCashInput('')
      void downloadCashReport(session).catch((error) => setCashError(`La caja se cerró, pero no se pudo generar el PDF. ${error instanceof Error ? error.message : 'Intenta nuevamente.'}`))
    } catch (error) {
      setCashError(error instanceof Error ? error.message : 'No se pudo cerrar la caja.')
    } finally {
      setIsClosingCash(false)
    }
  }
  const toggleArticle = (article: string) => {
    const selected = form.articles.includes(article)
    update('articles', selected ? form.articles.filter((item) => item !== article) : [...form.articles, article])
    if (!selected && !form.articlePrices?.[article]) update('articlePrices', { ...(form.articlePrices || {}), [article]: '' })
  }
  const addArticle = () => {
    const article = newArticle.trim()
    if (!article || form.articles.includes(article)) return
    update('articles', [...form.articles, article])
    update('articlePrices', { ...(form.articlePrices || {}), [article]: '' })
    setNewArticle('')
  }
  const startNew = () => { if (businessDataStatus !== 'ready') return; clientLookupSequence.current += 1; autoFilledClient.current = null; setClientLookupStatus('idle'); setForm(emptyContract); setPrintedContractNumber(null); setActiveContractNumber(contractNumber); setStep(1); navigateTo('form') }
  const saveContract = async (keepReview = false): Promise<Contract | null> => {
    setSaveError('')
    if (!saleSellers.includes(form.seller)) {
      setSaveError('Selecciona quién realizó el contrato.')
      return null
    }
    if (!form.depositValue.trim()) {
      setSaveError('Ingresa la seña abonada. Si no hubo seña, escribe 0.')
      return null
    }
    if (businessDataStatus !== 'ready') {
      setSaveError('Espera a que se sincronicen los contratos antes de guardar.')
      return null
    }
    if (cashSessionStatus !== 'open') {
      setSaveError('Abre una caja antes de registrar pagos o contratos.')
      return null
    }
    setIsSaving(true)
    const contract: Contract = { ...form, tenant: form.tenant.trim().toLocaleUpperCase('es'), totalValue: String(totalAmount), contractNumber: activeContractNumber, cashSessionId: dailyCashSession?.id, id: crypto.randomUUID(), createdAt: new Date().toISOString() }
    let savedContract = contract

    try {
      if (firebaseEnabled) savedContract = await saveContractToFirestore(contract) as Contract
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'No se pudo guardar en Firebase.')
      setIsSaving(false)
      return null
    }

    const next = [savedContract, ...contracts]
    setContracts(next)
    setContractNumber(savedContract.contractNumber + 1)
    localStorage.setItem('sastreria-contracts', JSON.stringify(next))
    localStorage.setItem('sastreria-next-contract-number', String(savedContract.contractNumber + 1))
    setForm(savedContract)
    setPrintedContractNumber(savedContract.contractNumber)
    setActiveContractNumber(savedContract.contractNumber + 1)
    navigateTo(keepReview ? 'review' : 'history')
    setIsSaving(false)
    return savedContract
  }
  const formatContractNumber = (value: number) => `${CONTRACT_PREFIX} - N° ${String(value).padStart(7, '0')}`
  const formatDate = (date: string) => date ? new Intl.DateTimeFormat('es-PY', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${date}T12:00:00`)) : 'Sin definir'
  const guarani = (value: string | number) => {
    const amount = parseAmount(value)
    return `GS. ${amount.toLocaleString('es-PY', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
  }
  const money = (value: string | number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(parseAmount(value))
  const formatGsInput = (value: string | number) => String(value ?? '').trim() ? parseAmount(value).toLocaleString('es-PY', { maximumFractionDigits: 0 }) : ''
  const calculatedTotal = form.articles.reduce((sum, article) => sum + parseAmount(form.articlePrices?.[article] || 0), 0)
  const totalAmount = roundAmount(calculatedTotal || parseAmount(form.totalValue))
  const promissoryValue = roundAmount(totalAmount * 5)
  const señaAmount = Math.min(parseAmount(form.depositValue), totalAmount)
  const balanceAmount = roundAmount(totalAmount - señaAmount)
  const rentalEntries = form.articles.length ? form.articles : ['SIN ARTÍCULOS SELECCIONADOS']
  const reservePrintedNumber = () => {
    const currentNumber = Number(form.contractNumber || printedContractNumber || activeContractNumber)
    if (!form.contractNumber && printedContractNumber === null) {
      setPrintedContractNumber(currentNumber)
      setContractNumber(currentNumber + 1)
      localStorage.setItem('sastreria-next-contract-number', String(currentNumber + 1))
    }
    return currentNumber
  }
  useEffect(() => {
    if (view !== 'review' || form.contractNumber || printedContractNumber !== null) return
    const currentNumber = reservePrintedNumber()
    setForm((current) => current.contractNumber ? current : { ...current, contractNumber: currentNumber })
  }, [view, form.contractNumber, printedContractNumber])

  useEffect(() => () => {
    if (navigationTimer.current) window.clearTimeout(navigationTimer.current)
  }, [])
  const printContract = async () => {
    setPdfError('')
    try {
      if ('id' in form && form.id) {
        await downloadPdf()
        return
      }
      const savedContract = await saveContract(true)
      if (savedContract) await downloadPdf(savedContract)
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : 'No se pudo generar el PDF del contrato.')
    }
  }
  const deleteContract = (id: string) => {
    const nextContracts = contracts.filter((contract) => contract.id !== id)
    setContracts(nextContracts)
    localStorage.setItem('sastreria-contracts', JSON.stringify(nextContracts))

    if ('id' in form && form.id === id) {
      setForm(emptyContract)
      setPrintedContractNumber(null)
      navigateTo('history')
    }
  }
  const addSaleItem = () => {
    const product = products.find((item) => item.id === saleForm.productId)
    const quantity = Number(saleForm.quantity || 0)
    const unitPrice = parseAmount(saleForm.unitPrice)
    if (!product || quantity <= 0 || unitPrice <= 0) {
      setCashError('Selecciona un producto con cantidad y precio válidos.')
      return
    }

    setSaleCart((current) => [...current, {
      id: crypto.randomUUID(),
      productId: product.id,
      productName: product.name,
      quantity,
      unitPrice,
    }])
    setSalePaymentAmount(String(saleCartTotal + quantity * unitPrice))
    setSaleForm((current) => ({ ...current, quantity: 1 }))
    setCashError('')
    setSaleSuccess('')
  }
  const removeSaleItem = (id: string) => {
    const nextCart = saleCart.filter((item) => item.id !== id)
    setSaleCart(nextCart)
    setSalePaymentAmount(nextCart.length ? String(nextCart.reduce((total, item) => total + item.quantity * item.unitPrice, 0)) : '')
  }
  const getNextLocalReceiptNumber = () => {
    const storedNumbers = sales.flatMap((sale) => [
      sale.receiptNumber,
      ...(sale.payments || []).map((payment) => payment.receiptNumber),
    ]).map((receipt) => Number(/^REC-(\d+)$/.exec(receipt || '')?.[1] || 0))
    return `REC-${String(Math.max(0, ...storedNumbers) + 1).padStart(7, '0')}`
  }
  const previewPaymentReceipt = async (sale: Sale, payment: SalePayment) => {
    const { jsPDF } = await import('jspdf')
    const pdf = new jsPDF({ orientation: 'landscape', format: [210, 140], unit: 'mm' })
    const response = await fetch(contractLetterhead)
    if (!response.ok) throw new Error('No se pudo cargar el membrete del recibo.')
    const letterhead = new Uint8Array(await response.arrayBuffer())
    const pageHeight = 140
    const pageWidth = pdf.internal.pageSize.getWidth()
    const left = 12
    const right = pageWidth - left
    const contentWidth = right - left
    const paidAmount = getSalePaidAmount(sale)
    const balance = getSaleBalance(sale)
    const paymentLabel = payment.kind === 'initial' && balance > 0 ? 'SEÑA DE VENTA' : payment.kind === 'collection' ? 'ABONO DE VENTA' : 'PAGO DE VENTA'
    const details = sale.items?.length
      ? sale.items.map((item) => `${item.quantity} x ${item.productName}: ${guarani(item.quantity * item.unitPrice)}`).join('  ·  ')
      : `${sale.productName}: ${guarani(sale.totalAmount || sale.unitPrice)}`
    const totals = [
      ['Total de la venta', getSaleTotal(sale)],
      ['Pagado acumulado', paidAmount],
      ['Abonado en este recibo', payment.amount],
      ['Saldo pendiente', balance],
    ] as const

    pdf.setDrawColor(214, 173, 104)
    pdf.setLineWidth(0.5)
    pdf.line(left, 4, right, 4)
    pdf.addImage(letterhead, 'PNG', left, 7, 62, 62 * 438 / 657)
    pdf.setTextColor(29, 42, 36)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(11)
    pdf.text('RECIBO DE PAGO', right, 17, { align: 'right' })
    pdf.setTextColor(160, 116, 46)
    pdf.setFontSize(9)
    pdf.text(payment.receiptNumber || sale.receiptNumber, right, 24, { align: 'right' })
    pdf.setTextColor(29, 42, 36)
    pdf.setFontSize(8)
    pdf.text(paymentLabel, right, 31, { align: 'right' })
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.text(`Fecha: ${formatDateTime24(payment.paidAt)}`, right, 38, { align: 'right' })
    pdf.line(left, 49, right, 49)

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    const customerLines = pdf.splitTextToSize(`Cliente: ${sale.customer}`, contentWidth)
    pdf.text(customerLines, left, 57, { lineHeightFactor: 1.1 })
    const customerLineHeight = 8 * 0.55
    const customerInfoY = 57 + customerLines.length * customerLineHeight + 3
    pdf.setFont('helvetica', 'normal')
    pdf.text(`CI: ${sale.customerDocument || 'N/D'}     Venta: ${sale.receiptNumber || 'N/D'}`, left, customerInfoY, { maxWidth: contentWidth })
    pdf.setFont('helvetica', 'bold')
    const detailHeadingY = customerInfoY + 8
    pdf.text('Detalle', left, detailHeadingY)
    pdf.setFont('helvetica', 'normal')

    let detailFontSize = 8
    let detailLines: string[] = []
    let detailLineHeight = 4
    let detailStartY = detailHeadingY + 6
    let detailBottom = 0
    let totalsStart = 0
    let footerY = 0
    for (; detailFontSize >= 5; detailFontSize -= 0.5) {
      pdf.setFontSize(detailFontSize)
      detailLines = pdf.splitTextToSize(details, contentWidth)
      detailLineHeight = detailFontSize * 0.55
      detailBottom = detailStartY + detailLines.length * detailLineHeight
      totalsStart = detailBottom + 8
      footerY = totalsStart + totals.length * 5 + 1
      if (footerY <= pageHeight - 17) break
    }

    pdf.setFontSize(detailFontSize)
    pdf.text(detailLines, left, detailStartY, { lineHeightFactor: 1.1 })
    pdf.line(left, detailBottom + 2, right, detailBottom + 2)

    let y = totalsStart
    totals.forEach(([label, amount]) => {
      pdf.setFont('helvetica', label === 'Saldo pendiente' ? 'bold' : 'normal')
      pdf.setFontSize(8)
      pdf.text(label, left, y)
      pdf.text(guarani(amount), right, y, { align: 'right' })
      y += 5
    })
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7.5)
    pdf.text(`Medio de pago: ${payment.paymentMethod || 'Efectivo'}`, left, y + 1)
    pdf.setTextColor(98, 112, 104)
    pdf.setFontSize(6.5)
    pdf.text('Conserve este recibo para consultar el saldo de la venta.', right, pageHeight - 6, { align: 'right' })
    pdf.setDrawColor(214, 173, 104)
    pdf.line(left, pageHeight - 4, right, pageHeight - 4)
    openPdfPreview(pdf.output('blob'), `recibo-${payment.receiptNumber || sale.receiptNumber}.pdf`, 'recibo')
  }
  const handleSaleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saleSubmissionLock.current) return
    setSaleSuccess('')
    setCashError('')
    setReceiptError('')
    if (!dailyCashSession || cashSessionStatus !== 'open') {
      setCashError('Abre una caja antes de registrar ventas.')
      return
    }

    if (saleCart.length === 0) {
      setCashError('Agrega al menos un producto antes de guardar la venta.')
      return
    }
    if (!saleSellers.includes(saleForm.seller)) {
      setCashError('Selecciona quién realizó la venta.')
      return
    }
    saleSubmissionLock.current = true
    const totalAmount = saleCartTotal
    const receivedAmount = parseAmount(salePaymentAmount)
    if (receivedAmount > totalAmount) {
      setCashError('El monto recibido no puede superar el total de la venta.')
      saleSubmissionLock.current = false
      return
    }

    let sale: Sale = {
      id: crypto.randomUUID(),
      seller: saleForm.seller,
      productId: saleCart[0].productId,
      productName: getSaleDescription({ items: saleCart }),
      quantity: 1,
      unitPrice: totalAmount,
      totalAmount,
      items: saleCart,
      soldAt: new Date().toISOString(),
      cashSessionId: dailyCashSession.id,
      customerDocument: saleForm.customerDocument.trim(),
      customer: saleForm.customer.trim().toLocaleUpperCase('es') || 'VENTA DIRECTA',
      customerPhone: saleForm.customerPhone.trim(),
      customerAddress: saleForm.customerAddress.trim(),
      paymentMethod: saleForm.paymentMethod,
      receiptNumber: '',
    }
    let payment: SalePayment = {
      id: crypto.randomUUID(),
      amount: receivedAmount,
      paymentMethod: saleForm.paymentMethod,
      paidAt: sale.soldAt,
      cashSessionId: dailyCashSession.id,
      kind: 'initial',
    }

    setIsSavingSale(true)
    try {
      if (firebaseEnabled) {
        const result = await saveSaleToFirestore(sale, payment)
        sale = result.sale as Sale
        payment = result.payment
      } else {
        payment = { ...payment, receiptNumber: getNextLocalReceiptNumber() }
        sale = { ...sale, receiptNumber: payment.receiptNumber || '', payments: [payment] }
      }
      const nextSales = [sale, ...sales]
      setSales(nextSales)
      localStorage.setItem('sastreria-sales', JSON.stringify(nextSales))
      setSaleCart([])
      setSaleForm(saleDefaultForm)
      setSalePaymentAmount('')
      saleClientLookupSequence.current += 1
      setSaleClientLookupStatus('idle')
      try {
        await previewPaymentReceipt(sale, payment)
        setSaleSuccess(`Venta guardada. Recibo ${payment.receiptNumber} listo para imprimir. Saldo pendiente: ${guarani(getSaleBalance(sale))}.`)
      } catch (error) {
        setReceiptError(error instanceof Error ? `La venta se guardó, pero no se pudo generar el recibo: ${error.message}` : 'La venta se guardó, pero no se pudo generar el recibo.')
        setSaleSuccess(`Venta guardada. Saldo pendiente: ${guarani(getSaleBalance(sale))}.`)
      }
    } catch (error) {
      setCashError(error instanceof Error ? error.message : 'No se pudo guardar la venta.')
    } finally {
      saleSubmissionLock.current = false
      setIsSavingSale(false)
    }
  }
  const openCollectionDialog = (sale: Sale) => {
    setCollectionSale(sale)
    setCollectionPaymentAmount(String(getSaleBalance(sale)))
    setCollectionPaymentMethod('Efectivo')
    setCollectionError('')
    setCollectionSuccess('')
    setReceiptError('')
  }
  const handleCollectionSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (collectionSubmissionLock.current || !collectionSale) return
    setCollectionError('')
    setCollectionSuccess('')
    setReceiptError('')
    if (!dailyCashSession || cashSessionStatus !== 'open') {
      setCollectionError('Abre una caja antes de registrar un abono.')
      return
    }

    const currentSale = sales.find((sale) => sale.id === collectionSale.id)
    if (!currentSale) {
      setCollectionError('No se encontró la venta seleccionada. Actualiza la pantalla e inténtalo nuevamente.')
      return
    }
    const amount = parseAmount(collectionPaymentAmount)
    const remainingBalance = getSaleBalance(currentSale)
    if (amount <= 0 || amount > remainingBalance) {
      setCollectionError(`Ingresa un monto mayor que cero y hasta ${guarani(remainingBalance)}.`)
      return
    }

    collectionSubmissionLock.current = true
    setIsSavingCollection(true)
    let payment: SalePayment = {
      id: crypto.randomUUID(),
      amount,
      paymentMethod: collectionPaymentMethod,
      paidAt: new Date().toISOString(),
      cashSessionId: dailyCashSession.id,
      kind: 'collection',
    }
    try {
      let updatedSale: Sale
      if (firebaseEnabled) {
        const result = await recordSalePaymentToFirestore(currentSale.id, payment)
        updatedSale = result.sale as Sale
        payment = result.payment
      } else {
        payment = { ...payment, receiptNumber: getNextLocalReceiptNumber() }
        updatedSale = { ...currentSale, payments: [...(currentSale.payments || []), payment] }
      }
      const nextSales = sales.map((sale) => sale.id === updatedSale.id ? updatedSale : sale)
      setSales(nextSales)
      localStorage.setItem('sastreria-sales', JSON.stringify(nextSales))
      setCollectionSale(null)
      try {
        await previewPaymentReceipt(updatedSale, payment)
        setCollectionSuccess(`Abono registrado. Recibo ${payment.receiptNumber} listo para imprimir; saldo pendiente: ${guarani(getSaleBalance(updatedSale))}.`)
      } catch (error) {
        setCollectionSuccess(`Abono registrado. Saldo pendiente: ${guarani(getSaleBalance(updatedSale))}.`)
        setReceiptError(error instanceof Error ? `El abono se guardó, pero no se pudo generar el recibo: ${error.message}` : 'El abono se guardó, pero no se pudo generar el recibo.')
      }
    } catch (error) {
      setCollectionError(error instanceof Error ? error.message : 'No se pudo guardar el abono.')
    } finally {
      collectionSubmissionLock.current = false
      setIsSavingCollection(false)
    }
  }
  const downloadSavedPdf = async () => {
    setPdfError('')
    try {
      if ('id' in form && form.id) {
        await downloadPdf()
        return
      }
      const savedContract = await saveContract(true)
      if (savedContract) await downloadPdf(savedContract)
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : 'No se pudo generar el PDF del contrato.')
    }
  }
  const finishContract = async () => {
    setPdfError('')
    const savedContract = await saveContract()
    if (savedContract) {
      try {
        await downloadPdf(savedContract)
      } catch (error) {
        setPdfError(error instanceof Error ? `El contrato se guardó, pero no se pudo generar el PDF: ${error.message}` : 'El contrato se guardó, pero no se pudo generar el PDF.')
      }
    }
  }
  const downloadPdf = async (savedContract?: Contract) => {
    const { jsPDF } = await import('jspdf')
    const response = await fetch(contractLetterhead)
    if (!response.ok) throw new Error('No se pudo cargar el membrete del contrato.')
    const letterhead = new Uint8Array(await response.arrayBuffer())
    const contractId = savedContract?.contractNumber || reservePrintedNumber()
    const number = formatContractNumber(contractId)
    const pageWidth = 210
    const margin = 10
    const contentWidth = pageWidth - margin * 2

    const buildPdf = (scale: number) => {
    const pdf = new jsPDF({ format: 'a4', unit: 'mm' })
    let y = 14

    const writeParagraph = (text: string, size = 7.2) => {
      const fontSize = size * scale
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(fontSize)
      const lines = pdf.splitTextToSize(text, contentWidth)
      pdf.text(lines, margin, y)
      y += lines.length * (fontSize * 0.48) + 2.5 * scale
    }

    const writeClause = (label: string, text: string) => {
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(7.2 * scale)
      const labelWidth = pdf.getTextWidth(label)
      pdf.text(label, margin, y)
      pdf.line(margin + labelWidth, y + 0.8, margin + labelWidth + 1.5, y + 0.8)
      pdf.setFont('helvetica', 'normal')
      const rest = pdf.splitTextToSize(text, contentWidth - labelWidth - 10)
      pdf.text(rest, margin + labelWidth + 5, y)
      y += Math.max(rest.length, 1) * 3.25 * scale + 2.2 * scale
    }

    pdf.setTextColor(0, 0, 0)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(13)
    pdf.text('CONTRATO DE ALQUILER', margin, 13)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(8)
    pdf.text(number, margin, 21)
    pdf.addImage(letterhead, 'PNG', pageWidth - margin - 55, 7, 55, 55 * 438 / 657)
    const issuedAt = savedContract?.createdAt || ('createdAt' in form && typeof form.createdAt === 'string' ? form.createdAt : new Date().toISOString())
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(6.5)
    pdf.text(`EMITIDO ${formatDateTime24(issuedAt)}`, margin, 27)

    y = 49
    writeParagraph('El presente contrato de alquiler se efectuará entre la empresa SASTRERIA VLADIMIR ubicada en las calles 14 de mayo el Carlos Antonio López y Balderrama, en la ciudad de Luque y el denominado en adelante EL CLIENTE, que han convenido en celebrar el presente contrato sobre las cláusulas y condiciones siguientes:')

    writeClause('PRIMERA:', 'SASTRERIA VLADIMIR hace entrega en este acto a EL CLIENTE de la (las) prenda(s) y/o accesorios, en perfectas condiciones, y este lo recibe conforme, para el uso de la ocasión.')
    writeClause('SEGUNDA:', 'EL CLIENTE se compromete a dar buen uso a la (las) prenda(s) y/o accesorios, de acuerdo a los usos normales, expresamente a adoptar todas las medidas que sean necesarias a efectos de mantener la integridad y calidad de la prenda alquilada, así como a prevenir cualquier tipo de daño que se pudiere causar a la misma.')
    writeClause('TERCERA:', 'Por cada día de MORA en la entrega de la (las) prenda(s) y/o accesorios, se abonará una multa equivalente a cincuenta mil guaraníes (GS.50.000).')
    writeClause('CUARTA:', 'EL CLIENTE se compromete a hacer entrega de la (las) prenda(s) y/o accesorios el día estipulado en el presente contrato. En caso de que sea feriado, el día laboral inmediatamente siguiente en horas laborables de la SASTRERIA VLADIMIR. En caso de que transcurran más de cinco (5) días calendario contados a partir de la fecha de entrega acordada entre las partes sin que EL CLIENTE haya retornado la(s) prenda(s) y/o accesorios alquilados, la SASTRERIA VLADIMIR quedará facultada para adoptar las medidas judiciales y extrajudiciales que considere pertinente a efecto de obtener el pago de reposición de la prenda.')
    writeClause('QUINTA:', 'EL CLIENTE responderá a la SASTRERIA VLADIMIR por todo daño menor, desmejoras y/o ruina parcial de la(s) prenda(s), tanto en sus partes principales como en sus accesorios.')
    writeClause('SEXTA:', 'EL CLIENTE, en ningún caso podrá realizar arreglos, modificaciones, alteraciones, lavado u otros procesos sobre la(s) prenda(s) alquiladas. En caso de hacerlo, LA SASTRERIA VLADIMIR se reserva el derecho de cobrarle al CLIENTE la totalidad del valor de reposición de la prenda correspondiente.')
    writeClause('SEPTIMA:', 'EL CLIENTE no podrá dar en uso o subarrendar la(s) prenda(s) y/o accesorios objeto del alquiler descritos en el presente contrato a terceras personas bajo ninguna circunstancia.')
    writeClause('OCTAVA:', 'SASTRERIA VLADIMIR tendrá derecho a ejercer acciones legales, civiles, mercantiles o penales pertinentes contra EL CLIENTE, en caso de que no devuelva la(s) prenda(s) y/o accesorios, en el término pactado en este contrato.')
    writeClause('NOVENA:', 'EL CLIENTE está de acuerdo con el término y condiciones de la SASTRERIA VLADIMIR para el alquiler de prendas y accesorios.')
    writeClause('DECIMA:', 'El cliente declara estar en conocimiento y aceptar que las señas y/o anticipos abonados a SASTRERÍA VLADIMIR no son reembolsables, ya que los mismos se consideran pagos destinados a cubrir los trabajos realizados, la mano de obra, los materiales utilizados y los gastos derivados de la confección, modificación o preparación de la prenda solicitada. En caso de cancelación unilateral del pedido por parte del cliente, los importes abonados quedarán a favor de SASTRERÍA VLADIMIR en concepto de compensación por los trabajos y gastos incurridos.')


    const clientX = margin
    const orderX = 110
    const clientWidth = 80
    const orderWidth = 90

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.text('FICHA DEL CLIENTE', clientX, y + 5)
    pdf.text('DETALLE DE ORDEN DE PEDIDO', orderX, y + 5)
    y += 9

    pdf.rect(clientX, y, clientWidth, 68)
    pdf.rect(orderX, y, orderWidth, 68)

    const clientFields = [
      ['FIRMA', ''],
      ['NOMBRE', form.tenant || ''],
      ['C.I. N°', form.document || ''],
      ['DIRECCIÓN', form.address || ''],
      ['TELEFONO', form.phone || ''],
      ['F. RETIRO', formatDate(form.startDate) || ''],
      ['F. DEVOLUCIÓN', formatDate(form.endDate) || ''],
      ['TOTAL', guarani(totalAmount)],
      ['SEÑA', guarani(señaAmount)],
      ['SALDO', guarani(balanceAmount)],
    ]

    pdf.setFontSize(6.8)
    clientFields.forEach(([label, value], index) => {
      const rowY = y + 6 + index * 6.5
      pdf.setFont('helvetica', 'bold')
      pdf.text(label, clientX + 4, rowY)
      pdf.setFont('helvetica', 'normal')
      pdf.text(value || '__________', clientX + 32, rowY)
    })

    const orderItems = [...rentalEntries, 'TOTAL']
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(6.5)
    pdf.text('ALQUILER', orderX + 2, y + 6)
    pdf.text('CANT.', orderX + 25, y + 6)
    pdf.text('CODIGO', orderX + 41, y + 6)
    pdf.text('DETALLE', orderX + 57, y + 6)
    pdf.text('PRECIO', orderX + 80, y + 6)

    orderItems.forEach((item, index) => {
      const rowY = y + 11 + index * 5.1
      pdf.setFont('helvetica', 'normal')
      pdf.text(item.toUpperCase(), orderX + 2, rowY)
      pdf.text(item === 'TOTAL' ? '1' : '1', orderX + 26, rowY)
      pdf.text('', orderX + 42, rowY)
      pdf.text('', orderX + 58, rowY)
      pdf.text(item === 'TOTAL' ? guarani(totalAmount) : guarani(parseAmount(form.articlePrices?.[item] || 0)), orderX + 88, rowY, { align: 'right' })
    })

    y += 76

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(10)
    pdf.text('PAGARÉ A LA ORDEN', 105, y + 6, { align: 'center' })
    y += 10

    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(7.2)
    pdf.text(`Vencimiento: ${formatDate(form.endDate)}`, margin, y)
    pdf.text(`Monto: ${guarani(promissoryValue)}`, 140, y)
    y += 5
    pdf.text(`Nombre: ${form.tenant || '________________'}`, margin, y)
    pdf.text(number, 150, y, { align: 'right' })
    y += 9

    pdf.text(`C.I. N° ${form.document || '________________'}`, margin, y)
    y += 6

    const pagareText = `El día ${formatDate(form.endDate)} pagaré a SASTRERIA VLADIMIR, en su local comercial de esta ciudad, el importe de guaraníes ${guarani(promissoryValue)} por igual valor recibido en mercaderías a mi (nuestra) entera satisfacción. Este documento autoriza en forma irrevocable a la consulta y a la base de datos de inforconf conforme a lo establecido en la Ley 168, como también para que se pueda proveer la información a terceros interesados.`
    const pagareLines = pdf.splitTextToSize(pagareText, contentWidth)
    pdf.text(pagareLines, margin, y)
    y += pagareLines.length * 3.4 + 7

    pdf.text('Firma __________', margin, y)
    pdf.text(`Domicilio: ${form.address || '________________'}`, 77, y)
    pdf.text(`C.I. N° ${form.document || '________________'}`, 156, y)

    let stubTop = Math.max(y + 7, 255)
    if (stubTop + 37 > 294) {
      pdf.addPage()
      stubTop = 14
    }
    pdf.setLineDashPattern([2, 1.5], 0)
    pdf.setLineWidth(0.3)
    pdf.line(margin, stubTop, pageWidth - margin, stubTop)
    pdf.setLineDashPattern([], 0)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(6)
    pdf.text('- - CORTAR AQUÍ - -', 105, stubTop - 1, { align: 'center' })

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9)
    pdf.text('COPIA DEL CLIENTE · SASTRERIA VLADIMIR', margin, stubTop + 6)
    pdf.setFontSize(11)
    pdf.text(number, 146, stubTop + 6, { align: 'right' })
    pdf.addImage(letterhead, 'PNG', pageWidth - margin - 49, stubTop + 3, 49, 49 * 438 / 657)

    const stubRows: [string, string][] = [
      ['NOMBRE', form.tenant || ''],
      ['C.I. N°', form.document || ''],
      ['ARTÍCULOS', rentalEntries.join(', ')],
      ['RETIRO', formatDate(form.startDate) || ''],
      ['DEVOLUCIÓN', formatDate(form.endDate) || ''],
    ]
    pdf.setFontSize(7)
    stubRows.forEach(([label, value], index) => {
      const rowY = stubTop + 12 + index * 4.6
      pdf.setFont('helvetica', 'bold')
      pdf.text(label, margin, rowY)
      pdf.setFont('helvetica', 'normal')
      pdf.text(pdf.splitTextToSize(value || '__________', 60)[0], margin + 24, rowY)
    })

    const stubAmounts: [string, string][] = [['TOTAL', guarani(totalAmount)], ['SEÑA', guarani(señaAmount)], ['SALDO', guarani(balanceAmount)]]
    stubAmounts.forEach(([label, value], index) => {
      const rowY = stubTop + 12 + index * 4.6
      pdf.setFont('helvetica', 'bold')
      pdf.text(label, 100, rowY)
      pdf.setFont('helvetica', 'normal')
      pdf.text(value, 146, rowY, { align: 'right' })
    })
    pdf.setFont('helvetica', 'italic')
    pdf.setFontSize(6.2)
    pdf.text('Presente esta copia al devolver las prendas.', 146, stubTop + 34, { align: 'right' })

    return pdf
    }

    let finalPdf = buildPdf(1)
    for (let scale = 0.96; finalPdf.getNumberOfPages() > 1 && scale >= 0.7; scale -= 0.04) finalPdf = buildPdf(scale)

    const filename = `contrato-${String(contractId).padStart(7, '0')}.pdf`
    openPdfPreview(finalPdf.output('blob'), filename, 'contrato')
  }
  const openPdfPreview = (blob: Blob, filename: string, kind: 'contrato' | 'recibo' | 'cierre') => {
    const url = URL.createObjectURL(blob)
    setPdfPagesReady(false)
    setPdfPreview((current) => {
      if (current) URL.revokeObjectURL(current.url)
      return { url, filename, kind }
    })
  }
  const closePdfPreview = () => setPdfPreview((current) => {
    if (current) URL.revokeObjectURL(current.url)
    return null
  })
  const printPdfPreview = () => {
    if (pdfPagesReady) window.print()
  }

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const lockedUntil = readLoginLock()
    if (lockedUntil) {
      setLoginError(lockMessage(lockedUntil))
      return
    }
    setIsLoggingIn(true)
    setLoginError('')
    try {
      await signIn(login.email.trim(), login.password)
      localStorage.removeItem(LOGIN_ATTEMPTS_KEY)
      localStorage.removeItem(LOGIN_LOCK_KEY)
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
      if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
        const attempts = Number(localStorage.getItem(LOGIN_ATTEMPTS_KEY) || 0) + 1
        if (attempts >= MAX_LOGIN_ATTEMPTS) {
          const until = Date.now() + LOGIN_LOCK_MS
          localStorage.setItem(LOGIN_LOCK_KEY, String(until))
          localStorage.setItem(LOGIN_ATTEMPTS_KEY, String(attempts))
          setLoginError(lockMessage(until))
        } else {
          localStorage.setItem(LOGIN_ATTEMPTS_KEY, String(attempts))
          setLoginError(`Correo o contraseña incorrectos. Intentos restantes: ${MAX_LOGIN_ATTEMPTS - attempts}.`)
        }
      } else if (code === 'auth/too-many-requests') {
        setLoginError('Demasiados intentos. Espera un momento y vuelve a intentar.')
      } else if (code === 'auth/operation-not-allowed') {
        setLoginError('El acceso por correo y contraseña no está habilitado en Firebase.')
      } else {
        setLoginError(error instanceof Error ? error.message : 'No se pudo iniciar sesión. Verifica tu conexión e inténtalo de nuevo.')
      }
    } finally {
      setIsLoggingIn(false)
    }
  }

  const handleSaveClient = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingClient) return
    const name = editingClient.name.trim().toLocaleUpperCase('es')
    const document = editingClient.document.trim()
    const originalDocument = editingClient.originalDocument
    if (!name || !document) {
      setClientEditError('El nombre y la CI son obligatorios.')
      return
    }
    if (document !== originalDocument && registeredClients.some((client) => client.document === document)) {
      setClientEditError('Ya existe un cliente con esa CI.')
      return
    }
    const updated: RegisteredClient = { document, name, phone: editingClient.phone.trim(), address: editingClient.address.trim(), manuallyEdited: true, updatedAt: new Date().toISOString() }
    setIsSavingClient(true)
    setClientEditError('')
    try {
      if (firebaseEnabled) await renameClientInFirestore(originalDocument, { document, name: updated.name, phone: updated.phone || '', address: updated.address || '' })
      const next = [...firebaseClients.filter((client) => client.document !== originalDocument && client.document !== document), updated]
      setFirebaseClients(next)
      localStorage.setItem('sastreria-clientes', JSON.stringify(next))
      if (document !== originalDocument) {
        const nextContracts = contracts.map((contract) => contract.document === originalDocument ? { ...contract, document } : contract)
        const nextSales = sales.map((sale) => sale.customerDocument === originalDocument ? { ...sale, customerDocument: document } : sale)
        setContracts(nextContracts)
        setSales(nextSales)
        localStorage.setItem('sastreria-contracts', JSON.stringify(nextContracts))
        localStorage.setItem('sastreria-sales', JSON.stringify(nextSales))
      }
      setEditingClient(null)
    } catch (error) {
      setClientEditError(error instanceof Error ? error.message : 'No se pudo guardar el cliente.')
    } finally {
      setIsSavingClient(false)
    }
  }

  const handleLogout = async () => {
    try {
      await signOut()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'No se pudo cerrar la sesión.')
    }
  }

  const focusNextFieldOnEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    const target = event.target
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return
    if (target instanceof HTMLInputElement && ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'hidden', 'image'].includes(target.type)) return

    const form = target.form
    if (!form) return
    const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([disabled]), select:not([disabled]), button[type="submit"]:not([disabled])',
    )).filter((field) => field.getClientRects().length > 0)
    const nextField = fields[fields.indexOf(target) + 1]
    if (!nextField) return

    event.preventDefault()
    nextField.focus()
  }

  if (isAuthLoading) return <div className="login-screen" role="status" aria-live="polite"><div className="login-panel"><p>Verificando sesión segura...</p></div></div>
  if (!isAuthenticated) return <div className="login-screen" onKeyDown={focusNextFieldOnEnter}><div className="login-visual"><img src={loginBackground} alt="Sastrería Vladimir" /><strong>SASTRERÍA<br />VLADIMIR</strong><span>ALQUILERES · CONTRATOS · ESTILO</span></div><div className="login-panel"><div className="login-logo">S</div><p className="eyebrow">SASTRERÍA VLADIMIR / ADMIN</p><h1>Acceso privado.</h1><p className="login-copy">Ingresa con tu cuenta administradora para gestionar contratos y documentos.</p><form onSubmit={(event) => void handleLogin(event)} className="login-form"><label>Correo electrónico<input autoFocus required type="email" autoComplete="username" value={login.email} onChange={(event) => setLogin({ ...login, email: event.target.value })} placeholder="admin@ejemplo.com" /></label><label>Contraseña<input required type="password" autoComplete="current-password" value={login.password} onChange={(event) => setLogin({ ...login, password: event.target.value })} placeholder="••••••••" /></label>{loginError && <p className="login-error" role="alert">{loginError}</p>}<button className="primary-button" type="submit" disabled={isLoggingIn || !firebaseEnabled || readLoginLock() > 0}>{isLoggingIn ? 'Ingresando...' : 'Entrar al sistema'} <span>↗</span></button>{!firebaseEnabled && <p className="login-error" role="alert">Firebase no está configurado. No es posible iniciar sesión.</p>}</form><small className="login-hint">Autenticación segura administrada por Firebase.</small></div></div>

  return <div className="app-shell" onKeyDown={focusNextFieldOnEnter}>
    <header className="topbar"><button className="brand" aria-label="Volver al inicio" title="Volver al inicio" onClick={() => navigateTo('home')}><span className="brand-mark brand-thimble" aria-hidden="true"><span className="brand-thimble-rim" /></span><span>SASTRERÍA<br /><strong>CONTROL</strong></span></button><div className="topbar-actions"><div className="status"><span className="status-dot" /><strong className="status-mode">{firebaseEnabled ? 'MODO FIREBASE' : 'MODO SIN CONEXIÓN'}</strong><span className="status-separator">·</span><span className="status-detail">{firebaseEnabled ? 'DATOS SINCRONIZADOS CON FIREBASE' : 'DOCUMENTOS LOCALES · PRIVADOS'}</span></div><button className="header-nav-button" onClick={() => navigateTo('clients')}>Clientes</button><button className="header-nav-button" onClick={() => navigateTo('collections')}>Saldos pendientes</button><button className="header-nav-button" onClick={() => void openSalesTotals()}>Ventas Totales</button><button className="logout-button" onClick={() => void handleLogout()}>Cerrar sesión</button></div></header>
    <main className={isPageLoading ? 'page-shell is-loading' : 'page-shell'}>
      {isPageLoading && <div className="page-loader" role="status" aria-live="polite" aria-busy="true" aria-label="Cargando"><span className="page-loader-spinner" aria-hidden="true" /></div>}
      {businessDataStatus === 'loading' && <p role="status">Sincronizando contratos y datos con Firebase...</p>}
      {businessDataStatus === 'error' && <p className="login-error" role="alert">No se pudieron sincronizar los contratos: {businessDataError}. Revisa la conexión y vuelve a cargar la página.</p>}
      {pdfError && <p className="login-error" role="alert">{pdfError}</p>}
      {view === 'home' && <>
        <section className="home-toolbar" aria-label="Acciones rápidas">
          <div className="home-toolbar-actions">
            <button className="primary-button" disabled={businessDataStatus !== 'ready'} onClick={startNew}>＋ Nuevo contrato</button>
            <button className="secondary-button" onClick={() => navigateTo('sales')}>＋ Nueva venta</button>
            <button className="secondary-button" onClick={() => navigateTo('collections')}>Cobrar saldo</button>
          </div>
          <div className="home-cash-stack">
            <button className="home-cash-link" onClick={() => navigateTo('cash')}>
              <span><small>ACCESO DIRECTO</small><strong>Caja</strong></span>
              <span className="link-arrow">↗</span>
            </button>
            <div className="home-cash-bottom">
              <div className="home-latest-record"><small>ÚLTIMO REGISTRO</small><strong>{contractSummary.latestContractDate ? formatDateTime24(contractSummary.latestContractDate) : 'Sin datos'}</strong></div>
              <button type="button" className="withdrawal-button" disabled={cashSessionStatus !== 'open'} title={cashSessionStatus === 'open' ? 'Registrar un gasto pagado desde caja' : 'Abre una caja para registrar retiros'} onClick={() => { setCashWithdrawalAmount(''); setCashWithdrawalReason(''); setWithdrawalError(''); setIsCashWithdrawalDialogOpen(true) }}>Retiro de caja</button>
            </div>
          </div>
        </section>
        <section className="hero-section"><div className="hero-title-row"><h1>Contratos</h1><button type="button" className="hero-contract-count" aria-label={`Ver historial de ${contractSummary.totalContracts} contratos`} title="Ver historial de contratos" onClick={() => navigateTo('history')}><span>REGISTRADOS</span><strong>{contractSummary.totalContracts}</strong></button></div><div className="hero-figure"><div className="figure-label">ATELIER / 24</div><div className="suit-silhouette"><div className="lapel left" /><div className="lapel right" /><div className="shirt" /><div className="tie" /></div><div className="figure-caption">ORDEN · PRECISIÓN · ESTILO</div></div></section>
      </>}

      {view === 'form' && <section className="workspace"><div className="workspace-heading"><div><p className="eyebrow">CONTRATO {formatContractNumber(contractNumber)}{step > 1 ? ` / PASO 0${step}` : ''}</p><h2>{step === 1 ? 'Datos del arrendatario' : 'Artículos y valor'}</h2></div><button className="text-button" onClick={() => navigateTo('home')}>Cerrar ×</button></div><div className="progress"><span className="active" /><span className={step >= 2 ? 'active' : ''} /></div><div className="form-card"><form onSubmit={(event) => { event.preventDefault(); if (step < 2) setStep(step + 1); else void finishContract() }}><div className="field-grid">
        {step === 1 && <>
          <label>Vendedor<select required value={form.seller} onChange={(event) => update('seller', event.target.value)}><option value="">Selecciona un vendedor</option>{saleSellers.map((seller) => <option key={seller} value={seller}>{seller}</option>)}</select></label>
          <label>CI<input required aria-label="CI" value={form.document} onChange={(event) => updateDocument(event.target.value)} onBlur={() => void lookupClient()} placeholder="Ingrese CI" autoComplete="off" />
            {!firebaseEnabled && <small>La búsqueda de clientes requiere Firebase. Puedes completar los datos manualmente.</small>}
            {clientLookupStatus === 'loading' && <small role="status">Buscando cliente...</small>}
            {clientLookupStatus === 'found' && <small role="status">Cliente encontrado. Datos completados.</small>}
            {clientLookupStatus === 'not-found' && <small role="status">No se encontró un cliente con ese CI.</small>}
            {clientLookupStatus === 'error' && <small role="alert">No se pudo consultar el cliente. Verifica la conexión y los permisos de Firebase.</small>}
          </label>
          <label>Nombre completo<input required value={form.tenant} onChange={(event) => update('tenant', event.target.value.toLocaleUpperCase('es'))} placeholder="Ej. JUAN PÉREZ" /></label>
          <label>Número de teléfono<input required type="tel" inputMode="tel" pattern="\+595 9\d{8}" title="Formato: +595 9XXXXXXXX" value={form.phone} onChange={(event) => update('phone', formatParaguayPhone(event.target.value))} placeholder="+595 981234567" /></label>
          <label>Dirección de residencia<input required value={form.address} onChange={(event) => update('address', event.target.value)} placeholder="Calle, número, ciudad" /></label>
          <label>Inicio del contrato<DateInput value={form.startDate} onChange={(iso) => update('startDate', iso)} /></label>
          <label>Fin del contrato<DateInput value={form.endDate} onChange={(iso) => update('endDate', iso)} /></label>
        </>}
        {step === 2 && <>
          <fieldset className="article-picker wide"><legend>Selecciona los artículos a alquilar</legend><div className="article-grid">{catalog.map((article) => <label className="article-option" key={article}><input type="checkbox" checked={form.articles.includes(article)} onChange={() => toggleArticle(article)} /><span>{article}</span></label>)}{form.articles.filter((article) => !catalog.includes(article)).map((article) => <label className="article-option" key={article}><input type="checkbox" checked onChange={() => toggleArticle(article)} /><span>{article}</span></label>)}</div><div className="custom-article"><input value={newArticle} onChange={(e) => setNewArticle(e.target.value)} placeholder="Otro artículo" /><button type="button" className="secondary-button" onClick={addArticle}>Agregar artículo</button></div></fieldset>
          <div className="wide price-list"><b>Precio de cada artículo (GS.)</b>{form.articles.map((article) => <label key={article}>{article}<input type="number" min="0" value={form.articlePrices?.[article] || ''} onChange={(e) => update('articlePrices', { ...(form.articlePrices || {}), [article]: e.target.value })} placeholder="Ej. 150000" /></label>)}<strong>TOTAL: {guarani(totalAmount)}</strong></div>
          <div className="wide cash-card"><h3>Pago de la seña</h3><label>Forma de pago<select value={form.depositPaymentMethod || 'Efectivo'} onChange={(event) => update('depositPaymentMethod', event.target.value)}>{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label><small>La seña se registra junto al contrato y su número en el arqueo diario.</small></div>
          <label>Seña abonada<input required type="number" min="0" max={totalAmount} value={form.depositValue} onChange={(e) => update('depositValue', e.target.value)} placeholder="Ej. 50000" /><small>Obligatorio; escribe 0 si no hubo seña. Saldo pendiente: {guarani(balanceAmount)}</small></label>
          <label>Color<select required value={form.color} onChange={(e) => update('color', e.target.value)}><option value="">Selecciona un color</option>{[...garmentColors, ...(form.color && !garmentColors.includes(form.color) ? [form.color] : [])].map((color) => <option key={color} value={color}>{color}</option>)}</select></label>
          <label>Talla<select required value={form.size} onChange={(e) => update('size', e.target.value)}><option value="">Selecciona un talle</option>{garmentSizes.map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
          <label>Valor total del alquiler<input required type="number" min="0" value={totalAmount || ''} readOnly /></label>
        </>}
      </div>{saveError && <p className="login-error" role="alert">{saveError}</p>}<div className="form-actions">{step > 1 && <button type="button" className="secondary-button" onClick={() => setStep(step - 1)}>← Atrás</button>}<button type="submit" className="primary-button" disabled={isSaving}>{step < 2 ? 'Continuar' : isSaving ? 'Guardando...' : 'Guardar contrato'} <span>↗</span></button></div></form></div></section>}

      {view === 'review' && <section className="workspace"><div className="workspace-heading"><div><p className="eyebrow">VISTA PREVIA A4 / CONTRATO {formatContractNumber(form.contractNumber || contractNumber)}</p><h2>Revisa los datos</h2></div><button className="text-button" onClick={() => setView('form')}>Editar ✎</button></div><article className="contract-preview"><div className="contract-head"><span>SC / CONTRATO {formatContractNumber(form.contractNumber || contractNumber)}</span><b>SASTRERÍA<br />CONTROL</b></div><h3>Contrato de arrendamiento<br />de traje formal</h3><p>Entre Sastrería Control y <strong>{form.tenant || 'el arrendatario'}</strong>, identificado con documento <strong>{form.document || 'pendiente'}</strong>, se acuerda el alquiler de los artículos descritos:</p><div className="preview-data"><div><small>ARTÍCULOS</small><strong>{form.articles.join(' · ') || 'Pendiente'}</strong></div><div><small>TRAJE / TALLA / COLOR</small><strong>{form.suit || 'Pendiente'} / {form.size || '—'} / {form.color || '—'}</strong></div><div><small>VIGENCIA</small><strong>{formatDate(form.startDate)} — {formatDate(form.endDate)}</strong></div><div><small>VALOR TOTAL</small><strong>{money(totalAmount)}</strong></div></div><p>{form.restrictions || 'El arrendatario se compromete a devolver los artículos en las mismas condiciones en que los recibe.'}</p>{form.promissoryNote && <div className="note-box"><b>PAGARÉ AUTOMÁTICO · {money(promissoryValue)}</b><span>Valor correspondiente a cinco veces el costo total del alquiler.</span></div>}<div className="signatures"><span>Firma arrendatario</span><span>Firma responsable</span></div></article>{saveError && <p className="login-error">{saveError}</p>}<div className="form-actions review-actions"><button className="secondary-button" onClick={() => setView('form')}>← Volver a editar</button><button className="primary-button" onClick={() => void printContract()}>Imprimir A4 <span>↗</span></button><button className="secondary-button" onClick={() => void downloadSavedPdf()}>Descargar PDF ↓</button><button className="save-button" disabled={isSaving} onClick={() => void saveContract()}>{isSaving ? 'Guardando...' : 'Guardar contrato'}</button></div></section>}

      {view === 'sales' && <section className="workspace">
        <div className="workspace-heading"><div><p className="eyebrow">VENTAS / {dateLabel.toUpperCase()}</p><h2>Registrar venta</h2></div><div className="cash-heading-actions"><button className="secondary-button" onClick={() => navigateTo('collections')}>Cobrar saldo pendiente</button><button className="text-button" onClick={() => navigateTo('cash')}>Ir a Caja ↗</button></div></div>
        {cashError && <p className="login-error" role="alert">{cashError}</p>}
        {receiptError && <p className="login-error" role="alert">{receiptError}</p>}
        {saleSuccess && <p className="sale-success" role="status">{saleSuccess}</p>}
        {cashSessionStatus === 'closed' ? <div className="cash-card full-width"><h3>Caja cerrada</h3><p>Abre una caja antes de registrar ventas.</p><button className="primary-button" onClick={() => { setOpeningBalanceInput(''); setCashSessionStatus('missing') }}>Abrir caja para vender <span>↗</span></button></div> : <div className="cash-grid sales-only">
          <form className="cash-card" onSubmit={(event) => void handleSaleSubmit(event)} onChange={() => setSaleSuccess('')}>
            <label>Vendedor<select required value={saleForm.seller} onChange={(event) => setSaleForm({ ...saleForm, seller: event.target.value })}><option value="">Selecciona un vendedor</option>{saleSellers.map((seller) => <option key={seller} value={seller}>{seller}</option>)}</select></label>
            <label>CI del comprador<input required value={saleForm.customerDocument} onChange={(event) => { saleClientLookupSequence.current += 1; setSaleClientLookupStatus('idle'); setSaleForm({ ...saleForm, customerDocument: event.target.value, customer: '', customerPhone: '', customerAddress: '' }) }} onBlur={() => void lookupSaleClient()} placeholder="Ingrese CI" autoComplete="off" />{saleClientLookupStatus === 'loading' && <small role="status">Buscando en Firebase...</small>}{saleClientLookupStatus === 'found' && <small role="status">Cliente encontrado en Firebase.</small>}{saleClientLookupStatus === 'not-found' && <small role="status">Cliente nuevo; quedará registrado al guardar la venta.</small>}{saleClientLookupStatus === 'error' && <small role="alert">No se pudo consultar Firebase. Verifica la conexión.</small>}</label>
            <label>Nombre del comprador<input required value={saleForm.customer} onChange={(event) => setSaleForm({ ...saleForm, customer: event.target.value.toLocaleUpperCase('es') })} placeholder="Nombre y apellido" />{saleClientLookupStatus === 'not-found' && <small>Se guardará en el directorio junto con la venta.</small>}</label>
            {saleClientLookupStatus === 'not-found' && <>
              <label>Teléfono del comprador (opcional)<input type="tel" inputMode="tel" pattern="\+595 9\d{8}" title="Formato: +595 9XXXXXXXX" value={saleForm.customerPhone} onChange={(event) => setSaleForm({ ...saleForm, customerPhone: formatParaguayPhone(event.target.value) })} placeholder="+595 981234567" /></label>
              <label>Dirección del comprador (opcional)<input value={saleForm.customerAddress} onChange={(event) => setSaleForm({ ...saleForm, customerAddress: event.target.value })} placeholder="Dirección" /></label>
            </>}
            <label>Producto<select required value={saleForm.productId} onChange={(event) => { const product = products.find((item) => item.id === event.target.value); setSaleForm({ ...saleForm, productId: event.target.value, unitPrice: String(product?.price || 0) }) }}>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
            <label>Cantidad<input type="number" min="1" value={saleForm.quantity} onChange={(event) => setSaleForm({ ...saleForm, quantity: Number(event.target.value) || 1 })} /></label>
            <label>Precio unitario (GS.)<input required type="text" inputMode="numeric" value={formatGsInput(saleForm.unitPrice)} onChange={(event) => setSaleForm({ ...saleForm, unitPrice: event.target.value.replace(/\D/g, '') })} placeholder="150.000" /><small>Subtotal del artículo: {guarani(parseAmount(saleForm.unitPrice) * saleForm.quantity)}</small></label>
            <button type="button" className="secondary-button" onClick={addSaleItem}>Agregar artículo</button>
            {saleCart.length > 0 && <div className="sale-cart" aria-label="Artículos agregados a la venta">
              {saleCart.map((item) => <div className="sale-cart-row" key={item.id}>
                <span><strong>{item.productName}</strong><small>{guarani(item.unitPrice)} c/u</small></span>
                <span>{item.quantity}</span>
                <strong>{guarani(item.quantity * item.unitPrice)}</strong>
                <button type="button" className="sale-cart-remove" aria-label={`Quitar ${item.productName}`} onClick={() => removeSaleItem(item.id)}>Quitar</button>
              </div>)}
              <div className="sale-cart-total"><span>Total de la venta</span><strong>{guarani(saleCartTotal)}</strong></div>
            </div>}
            <label>Monto recibido ahora (GS.)<input type="text" inputMode="numeric" value={formatGsInput(salePaymentAmount)} onChange={(event) => setSalePaymentAmount(event.target.value.replace(/\D/g, ''))} placeholder="Ej. 150.000" /><small>Saldo pendiente: {guarani(Math.max(0, saleCartTotal - parseAmount(salePaymentAmount)))}</small></label>
            <label>Forma de pago<select value={saleForm.paymentMethod} onChange={(event) => setSaleForm({ ...saleForm, paymentMethod: event.target.value })}>{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
            <button type="submit" className="primary-button" disabled={isSavingSale || saleCart.length === 0}>{isSavingSale ? 'Guardando...' : 'Guardar venta y recibo'} <span>↗</span></button>
          </form>
        </div>}
      </section>}

      {view === 'salesTotals' && <section className="workspace">
        <div className="workspace-heading"><div><p className="eyebrow">RESUMEN DE VENTAS</p><h2>Ventas Totales</h2></div><button className="text-button" onClick={() => navigateTo('home')}>Cerrar ×</button></div>
        {salesTotalsAccessStatus === 'loading' && <div className="cash-card full-width"><p role="status">Consultando el código de acceso...</p></div>}
        {salesTotalsAccessStatus === 'error' && <div className="cash-card full-width"><p className="login-error" role="alert">{salesTotalsPinError}</p><button className="secondary-button" onClick={() => void openSalesTotals()}>Reintentar</button></div>}
        {(salesTotalsAccessStatus === 'setup' || salesTotalsAccessStatus === 'locked') && <div className="cash-card full-width sales-totals-access">
          <h3>{salesTotalsAccessStatus === 'setup' ? isChangingSalesTotalsPin ? 'Cambiar código' : 'Crear código de acceso' : 'Ingresa tu código'}</h3>
          <p>{salesTotalsAccessStatus === 'setup' && !isChangingSalesTotalsPin ? 'Crea un código de 4 a 8 números. Lo usarás cada vez que abras este apartado.' : 'Escribe el código para consultar los totales y el detalle de ventas.'}</p>
          <p className="sales-totals-notice">Este código solo bloquea la pantalla del apartado; no restringe por sí solo el acceso a los datos en Firebase.</p>
          <form onSubmit={(event) => void handleSalesTotalsPinSubmit(event)}>
            <label>{salesTotalsAccessStatus === 'setup' ? 'Nuevo código (4 a 8 números)' : 'Código de acceso'}<input autoFocus required type="password" inputMode="numeric" pattern="\d{4,8}" maxLength={8} autoComplete="off" value={salesTotalsPin} onChange={(event) => setSalesTotalsPin(event.target.value.replace(/\D/g, '').slice(0, 8))} /></label>
            {salesTotalsAccessStatus === 'setup' && <label>Repite el código<input required type="password" inputMode="numeric" pattern="\d{4,8}" maxLength={8} autoComplete="off" value={salesTotalsPinConfirmation} onChange={(event) => setSalesTotalsPinConfirmation(event.target.value.replace(/\D/g, '').slice(0, 8))} /></label>}
            {salesTotalsPinError && <p className="login-error" role="alert">{salesTotalsPinError}</p>}
            <div className="cash-modal-actions"><button type="button" className="secondary-button" onClick={() => navigateTo('home')}>Cancelar</button><button type="submit" className="primary-button">{salesTotalsAccessStatus === 'setup' ? 'Guardar código' : 'Ver ventas'}</button></div>
          </form>
        </div>}
        {salesTotalsAccessStatus === 'unlocked' && <>
          <div className="history-toolbar sales-totals-filters">
            <label>Mes<input type="month" value={salesTotalsMonth} onChange={(event) => setSalesTotalsMonth(event.target.value)} /></label>
            <label>Vendedor<select value={salesTotalsSellerFilter} onChange={(event) => setSalesTotalsSellerFilter(event.target.value)}><option>Todos</option>{saleSellers.map((seller) => <option key={seller}>{seller}</option>)}<option>Sin vendedor registrado</option></select></label>
            <span className="history-summary">{salesTotalsSummary.totalSales} ventas · {salesTotalsSummary.totalContracts} contratos · {new Intl.DateTimeFormat('es-PY', { month: 'long', year: 'numeric' }).format(new Date(`${salesTotalsMonth}-01T12:00:00`))}</span>
          </div>
          <div className="stats-grid sales-totals-grid">
            {Object.entries(salesTotalsSummary.totalsBySeller).map(([seller, summary]) => <article className="cash-card sales-total-card" key={seller}><span>{seller}</span><strong>{guarani(summary.total)}</strong><small>{summary.salesCount} {summary.salesCount === 1 ? 'venta' : 'ventas'} · {summary.contractsCount} {summary.contractsCount === 1 ? 'contrato' : 'contratos'}</small></article>)}
            <article className="cash-card sales-total-card sales-grand-total"><span>Total del mes</span><strong>{guarani(salesTotalsSummary.totalRevenue)}</strong><small>{salesTotalsSummary.totalSales} ventas · {salesTotalsSummary.totalContracts} contratos</small></article>
          </div>
          <div className="sales-report-actions">
            <button type="button" className="secondary-button" disabled={isGeneratingMonthlyPdf} onClick={() => void downloadMonthlySalesReport()}>{isGeneratingMonthlyPdf ? 'Generando PDF...' : 'Descargar resumen mensual PDF'}</button>
            {monthlyPdfError && <p className="login-error" role="alert">{monthlyPdfError}</p>}
          </div>
          <div className="cash-card full-width sales-totals-detail">
            <div className="withdrawal-list-heading"><h3>Detalle de ventas y contratos</h3><button type="button" className="text-button" onClick={() => { setIsChangingSalesTotalsPin(true); setSalesTotalsPin(''); setSalesTotalsPinConfirmation(''); setSalesTotalsPinError(''); setSalesTotalsAccessStatus('setup') }}>Cambiar código</button></div>
            {filteredMonthlyEntries.length === 0 ? <p className="cash-empty">No hay ventas ni contratos para este mes y vendedor.</p> : <div className="sales-list">{filteredMonthlyEntries.map((entry) => <article className="sale-row total-sale-row" key={entry.id}><span><strong>{entry.seller} · {entry.customer}</strong><small>{entry.kind} · {entry.reference} · {entry.description}</small></span><span>{formatDateTime24(entry.occurredAt)}</span><strong>{guarani(entry.amount)}</strong></article>)}</div>}
          </div>
        </>}
      </section>}

      {view === 'collections' && <section className="workspace">
        <div className="workspace-heading"><div><p className="eyebrow">CUENTAS POR COBRAR / {filteredOutstandingSales.length} PENDIENTES</p><h2>Saldos pendientes</h2></div><button className="text-button" onClick={() => navigateTo('cash')}>Ir a Caja ↗</button></div>
        {receiptError && <p className="login-error" role="alert">{receiptError}</p>}
        {collectionSuccess && <p className="sale-success" role="status">{collectionSuccess}</p>}
        <div className="history-toolbar"><input className="search-input" value={collectionSearchTerm} onChange={(event) => setCollectionSearchTerm(event.target.value)} placeholder="Buscar por código, nombre o CI" /><span className="history-summary">{filteredOutstandingSales.length} ventas pendientes</span></div>
        {filteredOutstandingSales.length === 0 ? <div className="empty-state"><span>✓</span><h3>{sales.some((sale) => getSaleBalance(sale) > 0) ? 'No hay coincidencias' : 'No hay saldos pendientes'}</h3><p>{sales.some((sale) => getSaleBalance(sale) > 0) ? 'Prueba buscar por el código del recibo, nombre o CI.' : 'Las ventas con saldo pendiente aparecerán aquí.'}</p></div> : <div className="cash-card full-width"><div className="sales-list">{filteredOutstandingSales.map((sale) => <article className="sale-row outstanding-sale-row" key={sale.id}>
          <span><strong>{sale.customer}</strong><small>CI {sale.customerDocument || 'N/D'} · Venta {sale.receiptNumber || sale.id} · {getSaleDescription(sale)}</small></span>
          <span>Pagado: {guarani(getSalePaidAmount(sale))}</span>
          <strong>Saldo: {guarani(getSaleBalance(sale))}</strong>
          <button type="button" className="secondary-button compact" onClick={() => openCollectionDialog(sale)}>Registrar abono</button>
        </article>)}</div></div>}
        {collectionSale && <div className="cash-modal-backdrop"><section className="cash-modal" role="dialog" aria-modal="true" aria-labelledby="collection-title">
          <p className="eyebrow">RECIBO {collectionSale.receiptNumber}</p><h2 id="collection-title">Registrar abono</h2>
          <p><strong>{collectionSale.customer}</strong> · CI {collectionSale.customerDocument || 'N/D'}</p>
          <div className="collection-summary"><span>Total de la venta<strong>{guarani(collectionSale.totalAmount || collectionSale.unitPrice)}</strong></span><span>Pagado<strong>{guarani(getSalePaidAmount(collectionSale))}</strong></span><span>Saldo pendiente<strong>{guarani(getSaleBalance(collectionSale))}</strong></span></div>
          <form onSubmit={(event) => void handleCollectionSubmit(event)}>
            <label>Monto del abono (GS.)<input autoFocus required type="text" inputMode="numeric" value={formatGsInput(collectionPaymentAmount)} onChange={(event) => setCollectionPaymentAmount(event.target.value.replace(/\D/g, ''))} /><small>Puedes cobrar una parte o el saldo total.</small></label>
            <label>Forma de pago<select value={collectionPaymentMethod} onChange={(event) => setCollectionPaymentMethod(event.target.value)}>{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
            {collectionError && <p className="login-error" role="alert">{collectionError}</p>}
            <div className="cash-modal-actions"><button type="button" className="secondary-button" onClick={() => setCollectionSale(null)} disabled={isSavingCollection}>Volver</button><button type="submit" className="primary-button" disabled={isSavingCollection}>{isSavingCollection ? 'Guardando...' : 'Guardar abono y recibo'}</button></div>
          </form>
        </section></div>}
      </section>}

      {view === 'cash' && <section className="workspace">
        <div className="workspace-heading"><div><p className="eyebrow">CAJA / {dateLabel.toUpperCase()}</p><h2>Control de caja</h2><p className="cash-session-status">{cashSessionStatus === 'open' ? `CAJA N° ${dailyCashSession?.sessionNumber} ABIERTA ${formatTime24(dailyCashSession?.openedAt)} · SALDO INICIAL ${guarani(dailyCashSession?.openingBalance || 0)}` : 'CERRADA'}</p></div><div className="cash-heading-actions">{cashSessionStatus === 'open' && <button className="save-button" onClick={() => setIsClosingCashDialogOpen(true)}>Cerrar caja</button>}{latestClosedCashSession && <button className="secondary-button" disabled={businessDataStatus !== 'ready'} onClick={() => { setCashError(''); void downloadCashReport(latestClosedCashSession).catch((error) => setCashError(error instanceof Error ? error.message : 'No se pudo generar el PDF del cierre.')) }}>Ver último cierre PDF</button>}<button className="text-button" onClick={() => navigateTo('home')}>Cerrar ×</button></div></div>
        {cashError && <p className="login-error" role="alert">{cashError}</p>}
        {cashSessionStatus === 'closed' ? <div className="cash-card full-width"><h3>Última caja cerrada · N° {dailyCashSession?.sessionNumber} · {formatDateTime24(dailyCashSession?.closedAt)}</h3><p>Puedes volver a ver y descargar el PDF del último cierre. Los contratos de alquileres se conservan en su historial.</p><button className="primary-button" onClick={() => { setOpeningBalanceInput(''); setCashSessionStatus('missing') }}>Abrir otra caja hoy <span>↗</span></button></div> : <>
          <div className="stats-grid cash-stats"><div className="stat-card"><span>Fondo inicial</span><strong>{guarani(dailyCashSession?.openingBalance || 0)}</strong></div><div className="stat-card"><span>Total ingresado</span><strong>{guarani(cashReconciliation.totalAmount)}</strong></div><div className="stat-card"><span>Retiros</span><strong>{guarani(totalCashWithdrawals)}</strong></div><div className="stat-card"><span>Efectivo esperado</span><strong>{guarani(expectedCash)}</strong></div></div>
          <div className="cash-card full-width">
            <h3>Movimientos de caja</h3>
            <div className="payment-totals">{paymentMethods.map((method) => <div className="payment-total" key={method}><span>{method}</span><strong>{guarani(cashReconciliation.totalsByMethod[method])}</strong></div>)}<div className="payment-total payment-grand-total"><span>Total ingresado</span><strong>{guarani(cashReconciliation.totalAmount)}</strong></div></div>
            {cashReconciliation.entries.length === 0 ? <p className="cash-empty">Aún no hay cobros registrados en esta caja.</p> : <div className="sales-list">{cashReconciliation.entries.map((entry) => <div className="sale-row reconciliation-row" key={entry.id}><span><strong>{entry.customer}</strong><small>CI {entry.customerDocument || 'N/D'} · {entry.reference} · {entry.concept}</small></span><span>{entry.paymentMethod}</span><strong>{guarani(entry.amount)}</strong><small>{formatTime24(entry.paidAt)}</small></div>)}</div>}
          </div>
          <div className="cash-card full-width"><div className="withdrawal-list-heading"><h3>Retiros de caja</h3><strong>{guarani(totalCashWithdrawals)}</strong></div>{cashWithdrawals.length === 0 ? <p className="cash-empty">Aún no hay retiros registrados en esta caja.</p> : <div className="sales-list">{cashWithdrawals.map((withdrawal) => <div className="sale-row withdrawal-row" key={withdrawal.id}><span><strong>{withdrawal.reason}</strong><small>Retiro justificado · {formatDateTime24(withdrawal.withdrawnAt)}</small></span><span>Gasto</span><strong>-{guarani(withdrawal.amount)}</strong></div>)}</div>}</div>
        </>}
      </section>}

      {view === 'history' && <section className="workspace"><div className="workspace-heading"><div><p className="eyebrow">ARCHIVO / {contracts.length} DOCUMENTOS</p><h2>Contratos guardados</h2></div><button className="primary-button compact" onClick={startNew}>＋ Nuevo</button></div><div className="history-toolbar"><input className="search-input" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Buscar por cliente, CI o artículo" /><span className="history-summary">{filteredContracts.length} resultados</span></div>{contracts.length === 0 ? <div className="empty-state"><span>◌</span><h3>Aún no hay contratos</h3><p>Tu archivo aparecerá aquí después de guardar el primero.</p><button className="secondary-button" onClick={startNew}>Crear primer contrato</button></div> : <div className="history-list">{filteredContracts.map((contract, index) => <div className="history-row" key={contract.id}><button type="button" className="history-main" onClick={() => { setForm(contract); navigateTo('review') }}><span className="row-number">{formatContractNumber(contract.contractNumber || index + 1)}</span><span><strong>{contract.tenant}</strong><small>{contract.suit || 'Sin traje'} · {money(contract.totalValue)} · {formatDateTime24(contract.createdAt)}</small></span><span className="row-status">GUARDADO</span><span>↗</span></button><button type="button" className="delete-button" onClick={() => deleteContract(contract.id)}>Eliminar</button></div>)}</div>}{filteredContracts.length === 0 && contracts.length > 0 && <div className="empty-state compact-empty"><span>⌕</span><h3>No hay coincidencias</h3><p>Prueba otra palabra clave o limpia la búsqueda.</p><button className="secondary-button" onClick={() => setSearchTerm('')}>Ver todos</button></div>}</section>}
      {pdfPreview && <div className="cash-modal-backdrop" role="dialog" aria-modal="true" aria-label={`Vista previa del ${pdfPreview.kind}`}><section className={`pdf-preview-modal pdf-preview-${pdfPreview.kind}`}><div className="pdf-preview-bar"><strong>Vista previa del {pdfPreview.kind} · {pdfPreview.kind === 'recibo' ? '21 × 14 cm · A4 horizontal' : 'A4'}</strong><div className="pdf-preview-actions"><button type="button" className="primary-button" onClick={printPdfPreview} disabled={!pdfPagesReady}>{pdfPreview.kind === 'recibo' ? 'Imprimir A4 horizontal' : 'Imprimir A4'}</button><a className="secondary-button" href={pdfPreview.url} download={pdfPreview.filename}>Descargar PDF</a><a className="secondary-button" href={pdfPreview.url} target="_blank" rel="noopener noreferrer">Abrir PDF</a><button type="button" className="secondary-button" onClick={closePdfPreview}>Cerrar ×</button></div></div><PdfPages key={pdfPreview.url} url={pdfPreview.url} kind={pdfPreview.kind} onReady={setPdfPagesReady} /></section></div>}
      {isAuthenticated && cashSessionStatus !== 'open' && cashSessionStatus !== 'closed' && <div className="cash-modal-backdrop"><section className="cash-modal" role="dialog" aria-modal="true" aria-labelledby="open-cash-title">
        <p className="eyebrow">NUEVA APERTURA DE CAJA / {dateLabel.toUpperCase()}</p>
        {cashSessionStatus === 'checking' ? <><h2 id="open-cash-title">Consultando caja</h2><p>Verificando la caja abierta en {firebaseEnabled ? 'Firebase' : 'este dispositivo'}...</p></> : cashSessionStatus === 'error' ? <><h2 id="open-cash-title">No se pudo consultar</h2><p>{cashError || 'Verifica tu conexión y los permisos de Firebase.'}</p><div className="cash-modal-actions"><button className="secondary-button" onClick={() => { setCashSessionStatus('checking'); void loadCashSessionsForDisplay(cashDateKey).then(({ session, latestClosed, warning }) => { setLatestClosedCashSession(latestClosed); setDailyCashSession(session); setCashSessionStatus(session?.status || 'missing'); setCashError(warning) }).catch((error) => { setCashSessionStatus('error'); setCashError(error instanceof Error ? error.message : 'No se pudo consultar Firebase.') }) }}>Reintentar</button><button className="text-button" onClick={() => void handleLogout()}>Cerrar sesión</button></div></> : <><h2 id="open-cash-title">Apertura de caja</h2><p>Ingresa el fondo inicial para abrir la caja. La caja permanecerá abierta aunque cambie el día y solo se cerrará cuando la cierres manualmente.</p><form onSubmit={(event) => void handleOpenCash(event)}><label>Monto de apertura (GS.)<input autoFocus required type="text" inputMode="numeric" value={formatGsInput(openingBalanceInput)} onChange={(event) => setOpeningBalanceInput(event.target.value.replace(/\D/g, ''))} placeholder="Ej. 500.000" /></label>{cashError && <p className="login-error" role="alert">{cashError}</p>}<button type="submit" className="primary-button" disabled={isOpeningCash}>{isOpeningCash ? 'Abriendo...' : 'Abrir caja'} <span>↗</span></button></form></>}
      </section></div>}
      {isClosingCashDialogOpen && <div className="cash-modal-backdrop"><section className="cash-modal" role="dialog" aria-modal="true" aria-labelledby="close-cash-title">
        <p className="eyebrow">CIERRE DE CAJA / {dateLabel.toUpperCase()}</p><h2 id="close-cash-title">Cuenta el efectivo</h2>
        <div className="cash-close-summary"><span>Fondo inicial<strong>{guarani(dailyCashSession?.openingBalance || 0)}</strong></span><span>Ingresos totales<strong>{guarani(cashReconciliation.totalAmount)}</strong></span><span>Retiros<strong>{guarani(totalCashWithdrawals)}</strong></span><span>Efectivo esperado<strong>{guarani(expectedCash)}</strong></span></div>
        <form onSubmit={(event) => void handleCloseCash(event)}><label>Efectivo contado en caja (GS.)<input autoFocus required type="text" inputMode="numeric" value={formatGsInput(closingCashInput)} onChange={(event) => setClosingCashInput(event.target.value.replace(/\D/g, ''))} placeholder="Ej. 500.000" /></label><p className="cash-difference">Diferencia: <strong>{formatGuaraniDifference(cashCloseSummary.cashDifference)}</strong></p>{cashError && <p className="login-error" role="alert">{cashError}</p>}<div className="cash-modal-actions"><button type="button" className="secondary-button" onClick={() => setIsClosingCashDialogOpen(false)} disabled={isClosingCash}>Cancelar</button><button type="submit" className="save-button" disabled={isClosingCash}>{isClosingCash ? 'Cerrando...' : 'Cerrar caja y ver PDF'}</button></div></form>
      </section></div>}
      {isCashWithdrawalDialogOpen && <div className="cash-modal-backdrop"><section className="cash-modal" role="dialog" aria-modal="true" aria-labelledby="withdrawal-title">
        <p className="eyebrow">MOVIMIENTO DE CAJA / {dateLabel.toUpperCase()}</p><h2 id="withdrawal-title">Registrar retiro</h2>
        <p>Efectivo disponible: <strong>{guarani(cashAvailableForWithdrawal)}</strong>. El monto se descontará del cierre de caja.</p>
        <form onSubmit={(event) => void handleCashWithdrawalSubmit(event)}>
          <label>Monto del retiro (GS.)<input autoFocus required type="text" inputMode="numeric" value={formatGsInput(cashWithdrawalAmount)} onChange={(event) => setCashWithdrawalAmount(event.target.value.replace(/\D/g, ''))} placeholder="Ej. 50.000" /><small>Disponible: {guarani(cashAvailableForWithdrawal)}</small></label>
          <label>Justificación<textarea required maxLength={240} value={cashWithdrawalReason} onChange={(event) => setCashWithdrawalReason(event.target.value)} placeholder="Ej. Compra de papel higiénico" /></label>
          {withdrawalError && <p className="login-error" role="alert">{withdrawalError}</p>}
          <div className="cash-modal-actions"><button type="button" className="secondary-button" onClick={() => setIsCashWithdrawalDialogOpen(false)} disabled={isSavingCashWithdrawal}>Cancelar</button><button type="submit" className="save-button" disabled={isSavingCashWithdrawal}>{isSavingCashWithdrawal ? 'Registrando...' : 'Registrar retiro'}</button></div>
        </form>
      </section></div>}
      {view === 'clients' && <section className="workspace clients-workspace"><div className="workspace-heading"><div><p className="eyebrow">DIRECTORIO / {registeredClients.length} CLIENTES</p><h2>Clientes registrados</h2></div></div><div className="history-toolbar"><input className="search-input" value={clientSearchTerm} onChange={(event) => setClientSearchTerm(event.target.value)} placeholder="Buscar por nombre, CI, teléfono o dirección" /><span className="history-summary">{filteredClients.length} resultados</span></div>{filteredClients.length === 0 ? <div className="empty-state compact-empty"><span>⌕</span><h3>{registeredClients.length === 0 ? 'Aún no hay clientes registrados' : 'No hay coincidencias'}</h3><p>{registeredClients.length === 0 ? 'Los clientes aparecerán aquí al guardar contratos o ventas con CI.' : 'Prueba otro nombre o número de documento.'}</p></div> : <div className="client-list">{filteredClients.map((client) => <article className="client-row" key={client.document}><span className="client-monogram">{client.name.charAt(0).toUpperCase()}</span><span className="client-primary"><strong>{client.name} <button type="button" className="client-edit-button" onClick={() => { setClientEditError(''); setEditingClient({ originalDocument: client.document, document: client.document, name: client.name.toLocaleUpperCase('es'), phone: client.phone || '', address: client.address || '' }) }}>Editar ✎</button></strong><small>CI {client.document}</small></span><span className="client-detail">{client.phone || 'Teléfono no registrado'}</span><span className="client-detail">{client.address || 'Dirección no registrada'}</span><span className="client-updated">{client.updatedAt ? `ACTUALIZADO ${formatDateTime24(client.updatedAt)}` : 'REGISTRADO'}</span></article>)}</div>}{editingClient && <div className="cash-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-client-title"><div className="cash-modal"><h2 id="edit-client-title">Editar cliente</h2><form onSubmit={(event) => void handleSaveClient(event)}><label>CI<input autoFocus required inputMode="numeric" value={editingClient.document} onChange={(event) => setEditingClient({ ...editingClient, document: event.target.value })} /></label><label>Nombre completo<input required value={editingClient.name} onChange={(event) => setEditingClient({ ...editingClient, name: event.target.value.toLocaleUpperCase('es') })} /></label><label>Número de teléfono<input type="tel" inputMode="tel" pattern="\+595 9\d{8}" title="Formato: +595 9XXXXXXXX" value={editingClient.phone} onChange={(event) => setEditingClient({ ...editingClient, phone: formatParaguayPhone(event.target.value) })} placeholder="+595 981234567" /></label><label>Dirección<input value={editingClient.address} onChange={(event) => setEditingClient({ ...editingClient, address: event.target.value })} /></label>{clientEditError && <p className="login-error" role="alert">{clientEditError}</p>}<div className="cash-modal-actions"><button type="button" className="secondary-button" onClick={() => setEditingClient(null)}>Cancelar</button><button type="submit" className="primary-button" disabled={isSavingClient}>{isSavingClient ? 'Guardando...' : 'Guardar cambios'}</button></div></form></div></div>}</section>}
    </main><footer><div className="footer-brand"><strong>SASTRERÍA VLADIMIR</strong><span>DESDE 2012 <i>·</i> ELEGANCIA QUE DEJA HUELLA</span></div></footer>
  </div>
}

export default App
