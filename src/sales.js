import { parseAmount } from './money.js';

export const defaultProducts = [
  { id: 'camisa-blanca', name: 'Camisa blanca', price: 120000 },
  { id: 'camisa-celeste', name: 'Camisa celeste', price: 140000 },
  { id: 'camisa-rosa', name: 'Camisa rosa', price: 135000 },
  { id: 'traje', name: 'Traje', price: 520000 },
  { id: 'zapato', name: 'Zapato', price: 180000 },
  { id: 'cinto', name: 'Cinto', price: 90000 },
  { id: 'corbata', name: 'Corbata', price: 50000 },
  { id: 'chaleco', name: 'Chaleco', price: 120000 },
  { id: 'pantalon-solo', name: 'Pantalón solo', price: 180000 },
  { id: 'tintoreria', name: 'Tintorería', price: 0 },
  { id: 'compostura', name: 'Compostura', price: 0 },
  { id: 'confeccion-a-medida', name: 'Confección a medida', price: 0 },
  { id: 'tirantes', name: 'Tirantes', price: 0 },
  { id: 'gemelos', name: 'Gemelos', price: 0 },
  { id: 'sujeta-corbata', name: 'Sujeta corbata', price: 0 },
];

export const paymentMethods = ['Tarjeta de crédito', 'Tarjeta de débito', 'Efectivo', 'Transferencia'];
export const saleSellers = ['JUNIOR', 'RODRIGO', 'ENRIQUE'];

export function getLocalDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildCashCloseSummary(openingBalance, cashIncome, countedCash, cashWithdrawals = 0) {
  const expectedCash = Number(openingBalance || 0) + Number(cashIncome || 0) - Number(cashWithdrawals || 0);
  const actualCash = Number(countedCash || 0);
  return { expectedCash, countedCash: actualCash, cashDifference: actualCash - expectedCash };
}

function belongsToCashSession(item, cashSessionId, sessionNumber) {
  if (!cashSessionId) return true;
  if (item.cashSessionId) return item.cashSessionId === cashSessionId;
  return sessionNumber === 1;
}

export function getSaleTotal(sale = {}) {
  if (Array.isArray(sale.items) && sale.items.length > 0) {
    return sale.items.reduce((total, item) => total + Number(item.unitPrice || 0) * Number(item.quantity || 0), 0);
  }
  if (sale.totalAmount !== undefined) return Number(sale.totalAmount || 0);
  return Number(sale.unitPrice || 0) * Number(sale.quantity || 0);
}

export function getSaleItemCount(sale = {}) {
  if (Array.isArray(sale.items) && sale.items.length > 0) {
    return sale.items.reduce((total, item) => total + Number(item.quantity || 0), 0);
  }
  return Number(sale.quantity || 0);
}

export function getSaleDescription(sale = {}) {
  if (Array.isArray(sale.items) && sale.items.length > 0) {
    return sale.items.map((item) => `${item.productName || 'Producto'}${Number(item.quantity) > 1 ? ` x ${item.quantity}` : ''}`).join(', ');
  }
  return sale.productName || 'Venta';
}

export function getSalePayments(sale = {}) {
  if (Array.isArray(sale.payments)) return sale.payments;
  if (!sale.soldAt) return [];
  return [{
    id: sale.id,
    amount: getSaleTotal(sale),
    paymentMethod: sale.paymentMethod,
    paidAt: sale.soldAt,
    cashSessionId: sale.cashSessionId,
    receiptNumber: sale.receiptNumber,
    kind: 'legacy',
  }];
}

export function getSalePaidAmount(sale = {}) {
  return getSalePayments(sale).reduce((total, payment) => total + Number(payment.amount || 0), 0);
}

export function getSaleBalance(sale = {}) {
  return Math.max(0, getSaleTotal(sale) - getSalePaidAmount(sale));
}

function belongsToMonth(value, monthKey) {
  if (!value) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && getLocalDateKey(date).slice(0, 7) === monthKey;
}

export function buildSalesSummary(sales = [], dateKey = getLocalDateKey(), cashSessionId, sessionNumber = 1) {
  const todaySales = sales.filter((sale) => {
    if (!sale.soldAt) return false;
    return getLocalDateKey(sale.soldAt) === dateKey && belongsToCashSession(sale, cashSessionId, sessionNumber);
  });

  const totalRevenue = todaySales.reduce((sum, sale) => sum + getSaleTotal(sale), 0);
  const totalItems = todaySales.reduce((sum, sale) => sum + getSaleItemCount(sale), 0);

  return {
    totalRevenue,
    totalItems,
    todaySales: todaySales.length,
  };
}

export function buildMonthlySellerSummary(sales = [], contracts = [], monthKey) {
  const monthlySales = sales
    .filter((sale) => belongsToMonth(sale.soldAt, monthKey));
  const monthlyContracts = contracts.filter((contract) => belongsToMonth(contract.createdAt, monthKey));
  const sellerNames = [...saleSellers, 'Sin vendedor registrado'];
  const totalsBySeller = Object.fromEntries(sellerNames.map((seller) => [seller, {
    total: 0,
    salesTotal: 0,
    contractsTotal: 0,
    salesCount: 0,
    contractsCount: 0,
  }]));
  const entries = [
    ...monthlySales.map((sale) => ({
      id: `sale-${sale.id || sale.soldAt}`,
      seller: saleSellers.includes(sale.seller) ? sale.seller : 'Sin vendedor registrado',
      kind: 'Venta',
      occurredAt: sale.soldAt,
      customer: sale.customer || 'Venta directa',
      reference: sale.receiptNumber || `REC-${String(sale.id || '').slice(0, 8).toUpperCase()}`,
      description: getSaleDescription(sale),
      amount: getSaleTotal(sale),
    })),
    ...monthlyContracts.map((contract) => ({
      id: `contract-${contract.id || contract.createdAt}`,
      seller: saleSellers.includes(contract.seller) ? contract.seller : 'Sin vendedor registrado',
      kind: 'Contrato',
      occurredAt: contract.createdAt,
      customer: contract.tenant || 'Cliente sin nombre',
      reference: `CONTRATO N° ${String(contract.contractNumber || '').padStart(7, '0')}`,
      description: Array.isArray(contract.articles) && contract.articles.length > 0
        ? contract.articles.join(', ')
        : contract.suit || 'Alquiler',
      amount: parseAmount(contract.totalValue),
    })),
  ].sort((first, second) => second.occurredAt.localeCompare(first.occurredAt));
  for (const sale of monthlySales) {
    const seller = saleSellers.includes(sale.seller) ? sale.seller : 'Sin vendedor registrado';
    const amount = getSaleTotal(sale);
    totalsBySeller[seller].total += amount;
    totalsBySeller[seller].salesTotal += amount;
    totalsBySeller[seller].salesCount += 1;
  }
  for (const contract of monthlyContracts) {
    const seller = saleSellers.includes(contract.seller) ? contract.seller : 'Sin vendedor registrado';
    const amount = parseAmount(contract.totalValue);
    totalsBySeller[seller].total += amount;
    totalsBySeller[seller].contractsTotal += amount;
    totalsBySeller[seller].contractsCount += 1;
  }
  const dailyTotals = new Map();
  for (const entry of entries) {
    const dateKey = getLocalDateKey(entry.occurredAt);
    if (!dailyTotals.has(dateKey)) {
      dailyTotals.set(dateKey, {
        dateKey,
        salesCount: 0,
        salesTotal: 0,
        contractsCount: 0,
        contractsTotal: 0,
        total: 0,
      });
    }
    const day = dailyTotals.get(dateKey);
    if (entry.kind === 'Venta') {
      day.salesCount += 1;
      day.salesTotal += entry.amount;
    } else {
      day.contractsCount += 1;
      day.contractsTotal += entry.amount;
    }
    day.total += entry.amount;
  }

  return {
    entries,
    totalsBySeller,
    dailyTotals: [...dailyTotals.values()],
    totalRevenue: entries.reduce((total, entry) => total + entry.amount, 0),
    totalSales: monthlySales.length,
    totalContracts: monthlyContracts.length,
    totalRecords: entries.length,
  };
}

export function buildCashReconciliation(sales = [], contracts = [], dateKey = getLocalDateKey(), cashSessionId, sessionNumber = 1) {
  const belongsToCurrentCash = (item) => {
    if (!cashSessionId) return getLocalDateKey(item.soldAt || item.createdAt) === dateKey;
    if (item.cashSessionId) return item.cashSessionId === cashSessionId;
    return getLocalDateKey(item.soldAt || item.createdAt) === dateKey && belongsToCashSession(item, cashSessionId, sessionNumber);
  };
  const entries = [
    ...sales
      .flatMap((sale) => {
        const payments = [...getSalePayments(sale)].sort((first, second) => (first.paidAt || '').localeCompare(second.paidAt || ''))
        let cumulativePaid = 0
        return payments.flatMap((payment) => {
          cumulativePaid += Number(payment.amount || 0)
          const balanceAfterPayment = Math.max(0, getSaleTotal(sale) - cumulativePaid)
          if (Number(payment.amount || 0) <= 0 || !payment.paidAt || !belongsToCurrentCash({
            ...payment,
            soldAt: payment.paidAt,
            cashSessionId: payment.cashSessionId || sale.cashSessionId,
          })) return []
          const kind = payment.kind === 'legacy' || (payment.kind === 'initial' && balanceAfterPayment === 0)
            ? 'VENTA'
            : payment.kind === 'initial' ? 'SEÑA' : balanceAfterPayment === 0 ? 'CANCELACIÓN' : 'ABONO'
          return [{
              id: payment.id || sale.id,
              movementType: kind,
              customer: sale.customer || 'Venta directa',
              customerDocument: sale.customerDocument || '',
              reference: payment.receiptNumber || sale.receiptNumber || `REC-${String(sale.id || '').slice(0, 8).toUpperCase()}`,
              paymentMethod: paymentMethods.includes(payment.paymentMethod) ? payment.paymentMethod : 'Efectivo',
              amount: Number(payment.amount || 0),
              concept: payment.kind === 'initial' && balanceAfterPayment > 0 ? 'Seña de venta' : payment.kind === 'collection' ? 'Abono de venta' : getSaleDescription(sale),
              paidAt: payment.paidAt,
            }]
        })
      }),
    ...contracts
      .filter((contract) => contract.createdAt && belongsToCurrentCash(contract) && parseAmount(contract.depositValue) > 0)
      .map((contract) => ({
        id: `contract-${contract.id}`,
        movementType: 'ALQUILER',
        customer: contract.tenant || 'Cliente sin nombre',
        customerDocument: contract.document || '',
        reference: `CONTRATO N° ${String(contract.contractNumber || '').padStart(7, '0')}`,
        paymentMethod: paymentMethods.includes(contract.depositPaymentMethod) ? contract.depositPaymentMethod : 'Efectivo',
        amount: parseAmount(contract.depositValue),
        concept: 'Seña de alquiler',
        paidAt: contract.createdAt,
      })),
  ].sort((first, second) => second.paidAt.localeCompare(first.paidAt));

  const totalsByMethod = Object.fromEntries(paymentMethods.map((method) => [method, 0]));
  for (const entry of entries) totalsByMethod[entry.paymentMethod] += entry.amount;

  return {
    entries,
    totalsByMethod,
    totalAmount: entries.reduce((sum, entry) => sum + entry.amount, 0),
  };
}
