export type PaymentMethod = 'Tarjeta de crédito' | 'Tarjeta de débito' | 'Efectivo' | 'Transferencia'

export type SaleProduct = {
  id: string
  name: string
  price: number
}

export const defaultProducts: SaleProduct[]
export const paymentMethods: readonly PaymentMethod[]
export const saleSellers: readonly string[]
export function getLocalDateKey(value?: Date | string): string
export type SaleLineItem = {
  id?: string
  productId?: string
  productName?: string
  quantity?: number
  unitPrice?: number
}
export type SaleRecord = {
  id?: string
  seller?: string
  productId?: string
  productName?: string
  quantity?: number
  unitPrice?: number
  totalAmount?: number
  items?: SaleLineItem[]
  soldAt?: string
  cashSessionId?: string
  receiptNumber?: string
  paymentMethod?: string
  payments?: SalePayment[]
}
export type SalePayment = {
  id?: string
  amount: number
  paymentMethod?: string
  paidAt?: string
  cashSessionId?: string
  receiptNumber?: string
  kind?: 'initial' | 'collection' | 'legacy'
}
export function getSaleTotal(sale: SaleRecord): number
export function getSaleItemCount(sale: SaleRecord): number
export function getSaleDescription(sale: SaleRecord): string
export function getSalePayments(sale: SaleRecord): SalePayment[]
export function getSalePaidAmount(sale: SaleRecord): number
export function getSaleBalance(sale: SaleRecord): number
export function buildCashCloseSummary(openingBalance: number, cashIncome: number, countedCash: number, cashWithdrawals?: number): {
  expectedCash: number
  countedCash: number
  cashDifference: number
}

export function buildSalesSummary(sales: Array<{
  cashSessionId?: string
  soldAt?: string
  unitPrice?: number
  quantity?: number
  totalAmount?: number
  items?: SaleLineItem[]
}>, dateKey?: string, cashSessionId?: string, sessionNumber?: number): {
  totalRevenue: number
  totalItems: number
  todaySales: number
}

export function buildMonthlySellerSummary(
  sales: Array<SaleRecord & { customer?: string }>,
  contracts: Array<{
    id?: string
    seller?: string
    tenant?: string
    contractNumber?: number
    articles?: string[]
    suit?: string
    totalValue?: string | number
    createdAt?: string
  }>,
  monthKey: string,
): {
  entries: Array<{
    id: string
    seller: string
    kind: 'Venta' | 'Contrato'
    occurredAt: string
    customer: string
    reference: string
    description: string
    amount: number
  }>
  totalsBySeller: Record<string, { total: number; salesTotal: number; contractsTotal: number; salesCount: number; contractsCount: number }>
  dailyTotals: Array<{
    dateKey: string
    salesCount: number
    salesTotal: number
    contractsCount: number
    contractsTotal: number
    total: number
  }>
  totalRevenue: number
  totalSales: number
  totalContracts: number
  totalRecords: number
}

export function buildCashReconciliation(
  sales: Array<{
    id?: string
    cashSessionId?: string
    customer?: string
    customerDocument?: string
    receiptNumber?: string
    paymentMethod?: string
    payments?: SalePayment[]
    unitPrice?: number
    quantity?: number
    productName?: string
    soldAt?: string
    totalAmount?: number
    items?: SaleLineItem[]
  }>,
  contracts: Array<{
    id?: string
    cashSessionId?: string
    tenant?: string
    document?: string
    contractNumber?: number
    depositValue?: string | number
    depositPaymentMethod?: string
    createdAt?: string
  }>,
  dateKey?: string,
  cashSessionId?: string,
  sessionNumber?: number,
): {
  entries: Array<{
    id: string
    movementType: 'VENTA' | 'SEÑA' | 'ABONO' | 'CANCELACIÓN' | 'ALQUILER'
    customer: string
    customerDocument: string
    reference: string
    paymentMethod: PaymentMethod
    amount: number
    concept: string
    paidAt: string
  }>
  totalsByMethod: Record<PaymentMethod, number>
  totalAmount: number
}