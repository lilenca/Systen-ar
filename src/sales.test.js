import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCashCloseSummary, buildCashReconciliation, buildMonthlySellerSummary, buildSalesSummary, defaultProducts, getLocalDateKey, getSaleBalance, getSaleDescription, getSaleItemCount, getSalePaidAmount, getSaleTotal } from './sales.js';

test('sale products include the requested items without stock tracking', () => {
  assert.equal(defaultProducts.find((product) => product.id === 'tintoreria')?.name, 'Tintorería');
  assert.deepEqual(defaultProducts.filter((product) => ['corbata', 'chaleco', 'pantalon-solo'].includes(product.id)).map((product) => product.name), [
    'Corbata',
    'Chaleco',
    'Pantalón solo',
  ]);
  assert.equal(defaultProducts.some((product) => 'stock' in product), false);
});

test('summarize daily sales by revenue and number of products sold', () => {
  const sales = [
    { productId: 'camisa-blanca', productName: 'Camisa blanca', quantity: 2, unitPrice: 120000, soldAt: '2026-09-29T09:00:00.000Z' },
    { productId: 'traje', productName: 'Traje', quantity: 1, unitPrice: 450000, soldAt: '2026-09-29T12:30:00.000Z' },
    { productId: 'zapato', productName: 'Zapato', quantity: 1, unitPrice: 180000, soldAt: '2026-09-28T18:00:00.000Z' },
  ];

  assert.deepEqual(buildSalesSummary(sales, '2026-09-29'), {
    totalRevenue: 690000,
    totalItems: 3,
    todaySales: 2,
  });
});

test('summarizes monthly sale and contract totals by seller, including legacy records', () => {
  const summary = buildMonthlySellerSummary([
    { id: 'junior-sale', seller: 'JUNIOR', totalAmount: 120000, soldAt: '2026-09-29T09:00:00.000Z' },
    { id: 'rodrigo-sale', seller: 'RODRIGO', items: [{ quantity: 2, unitPrice: 50000 }], soldAt: '2026-09-15T10:00:00.000Z' },
    { id: 'legacy-sale', totalAmount: 25000, soldAt: '2026-09-01T10:00:00.000Z' },
    { id: 'other-month', seller: 'ENRIQUE', totalAmount: 999000, soldAt: '2026-10-01T12:00:00.000Z' },
  ], [
    { id: 'enrique-contract', seller: 'ENRIQUE', tenant: 'Marta', contractNumber: 8, articles: ['Traje'], totalValue: '300000', depositValue: '50000', createdAt: '2026-09-20T10:00:00.000Z' },
    { id: 'legacy-contract', tenant: 'Luis', contractNumber: 9, totalValue: '150000', createdAt: '2026-09-01T09:00:00.000Z' },
    { id: 'other-month-contract', seller: 'JUNIOR', totalValue: '800000', createdAt: '2026-10-01T12:00:00.000Z' },
  ], '2026-09');

  assert.equal(summary.totalRevenue, 695000);
  assert.equal(summary.totalSales, 3);
  assert.equal(summary.totalContracts, 2);
  assert.equal(summary.totalRecords, 5);
  assert.deepEqual(summary.totalsBySeller, {
    JUNIOR: { total: 120000, salesTotal: 120000, contractsTotal: 0, salesCount: 1, contractsCount: 0 },
    RODRIGO: { total: 100000, salesTotal: 100000, contractsTotal: 0, salesCount: 1, contractsCount: 0 },
    ENRIQUE: { total: 300000, salesTotal: 0, contractsTotal: 300000, salesCount: 0, contractsCount: 1 },
    'Sin vendedor registrado': { total: 175000, salesTotal: 25000, contractsTotal: 150000, salesCount: 1, contractsCount: 1 },
  });
  assert.deepEqual(summary.entries.map((entry) => entry.kind), ['Venta', 'Contrato', 'Venta', 'Venta', 'Contrato']);
  assert.deepEqual(summary.dailyTotals, [
    { dateKey: '2026-09-29', salesCount: 1, salesTotal: 120000, contractsCount: 0, contractsTotal: 0, total: 120000 },
    { dateKey: '2026-09-20', salesCount: 0, salesTotal: 0, contractsCount: 1, contractsTotal: 300000, total: 300000 },
    { dateKey: '2026-09-15', salesCount: 1, salesTotal: 100000, contractsCount: 0, contractsTotal: 0, total: 100000 },
    { dateKey: '2026-09-01', salesCount: 1, salesTotal: 25000, contractsCount: 1, contractsTotal: 150000, total: 175000 },
  ]);
});

test('reconcile daily sales and contract deposits by payment method and reference', () => {
  const result = buildCashReconciliation([
    { id: 'sale-1', productName: 'Camisa blanca', quantity: 2, unitPrice: 120000, soldAt: '2026-09-29T09:00:00.000Z', customer: 'Ana Pérez', paymentMethod: 'Tarjeta de débito', receiptNumber: 'REC-000001' },
    { id: 'sale-2', productName: 'Zapato', quantity: 1, unitPrice: 180000, soldAt: '2026-09-28T18:00:00.000Z', customer: 'Luis Vera', paymentMethod: 'Efectivo' },
  ], [
    { id: 'contract-1', contractNumber: 42, tenant: 'Carlos Díaz', depositValue: '50000', depositPaymentMethod: 'Transferencia', createdAt: '2026-09-29T10:00:00.000Z' },
    { id: 'contract-2', contractNumber: 43, tenant: 'Marta Ruiz', depositValue: '0', depositPaymentMethod: 'Efectivo', createdAt: '2026-09-29T11:00:00.000Z' },
  ], '2026-09-29');

  assert.equal(result.totalAmount, 290000);
  assert.deepEqual(result.totalsByMethod, {
    'Tarjeta de crédito': 0,
    'Tarjeta de débito': 240000,
    Efectivo: 0,
    Transferencia: 50000,
  });
  assert.deepEqual(result.entries.map(({ customer, reference }) => [customer, reference]), [
    ['Carlos Díaz', 'CONTRATO N° 0000042'],
    ['Ana Pérez', 'REC-000001'],
  ]);
  assert.deepEqual(result.entries.map(({ movementType }) => movementType), ['ALQUILER', 'VENTA']);
});

test('cash closing compares the counted amount with opening balance plus cash payments', () => {
  assert.deepEqual(buildCashCloseSummary(500000, 240000, 730000), {
    expectedCash: 740000,
    countedCash: 730000,
    cashDifference: -10000,
  });
});

test('cash withdrawals reduce the expected closing balance', () => {
  assert.deepEqual(buildCashCloseSummary(500000, 240000, 690000, 50000), {
    expectedCash: 690000,
    countedCash: 690000,
    cashDifference: 0,
  });
});

test('build local date keys from the device calendar', () => {
  assert.equal(getLocalDateKey(new Date(2026, 8, 29, 9, 30)), '2026-09-29');
});

test('cash reconciliation isolates multiple sessions opened on the same day', () => {
  const sales = [
    { id: 'first', cashSessionId: 'session-1', productName: 'Camisa', quantity: 1, unitPrice: 100000, soldAt: '2026-09-29T09:00:00.000Z' },
    { id: 'second', cashSessionId: 'session-2', productName: 'Corbata', quantity: 1, unitPrice: 50000, soldAt: '2026-09-29T12:00:00.000Z' },
  ];
  const contracts = [
    { id: 'rental-1', cashSessionId: 'session-1', contractNumber: 1, tenant: 'Ana', depositValue: '20000', depositPaymentMethod: 'Efectivo', createdAt: '2026-09-29T09:30:00.000Z' },
    { id: 'rental-2', cashSessionId: 'session-2', contractNumber: 2, tenant: 'Luis', depositValue: '15000', depositPaymentMethod: 'Efectivo', createdAt: '2026-09-29T12:30:00.000Z' },
  ];

  assert.equal(buildSalesSummary(sales, '2026-09-29', 'session-1', 1).totalRevenue, 100000);
  assert.equal(buildSalesSummary(sales, '2026-09-29', 'session-2', 2).totalRevenue, 50000);
  const firstCash = buildCashReconciliation(sales, contracts, '2026-09-29', 'session-1', 1);
  const secondCash = buildCashReconciliation(sales, contracts, '2026-09-29', 'session-2', 2);
  assert.equal(firstCash.totalAmount, 120000);
  assert.equal(secondCash.totalAmount, 65000);
  assert.deepEqual(secondCash.entries.map((entry) => entry.concept), ['Seña de alquiler', 'Corbata']);
});

test('cash reconciliation includes movements from previous days in the same open cash session', () => {
  const sales = [
    { id: 'yesterday-sale', cashSessionId: 'session-1', productName: 'Camisa', quantity: 1, unitPrice: 100000, soldAt: '2026-09-28T20:00:00.000Z' },
    { id: 'today-sale', cashSessionId: 'session-1', productName: 'Corbata', quantity: 1, unitPrice: 50000, soldAt: '2026-09-29T09:00:00.000Z' },
    { id: 'other-session-sale', cashSessionId: 'session-2', productName: 'Zapato', quantity: 1, unitPrice: 200000, soldAt: '2026-09-28T21:00:00.000Z' },
  ];
  const contracts = [
    { id: 'yesterday-contract', cashSessionId: 'session-1', tenant: 'Ana', depositValue: '20000', depositPaymentMethod: 'Efectivo', createdAt: '2026-09-28T20:30:00.000Z' },
  ];

  const result = buildCashReconciliation(sales, contracts, '2026-09-29', 'session-1', 1);
  assert.equal(result.totalAmount, 170000);
  assert.deepEqual(result.entries.map((entry) => entry.id), ['today-sale', 'contract-yesterday-contract', 'yesterday-sale']);
});

test('legacy movements without a session belong only to the first cash session on its opening date', () => {
  const sales = [
    { id: 'legacy-opening', quantity: 1, unitPrice: 100, soldAt: '2026-09-28T15:00:00.000Z' },
    { id: 'legacy-next-day', quantity: 1, unitPrice: 200, soldAt: '2026-09-29T15:00:00.000Z' },
    { id: 'current', cashSessionId: 'session-1', quantity: 1, unitPrice: 300, soldAt: '2026-09-29T15:00:00.000Z' },
  ];

  assert.equal(buildCashReconciliation(sales, [], '2026-09-28', 'session-1', 1).totalAmount, 400);
  assert.equal(buildCashReconciliation(sales, [], '2026-09-28', 'session-2', 2).totalAmount, 0);
  assert.equal(buildCashReconciliation(sales, [], '2026-09-28').totalAmount, 100);
});

test('a multi-item sale totals every product as one cash movement', () => {
  const sale = {
    id: 'multi-item-sale',
    items: [
      { productName: 'Camisa blanca', quantity: 2, unitPrice: 120000 },
      { productName: 'Cinto', quantity: 1, unitPrice: 90000 },
    ],
  };

  assert.equal(getSaleTotal(sale), 330000);
  assert.equal(getSaleItemCount(sale), 3);
  assert.equal(getSaleDescription(sale), 'Camisa blanca x 2, Cinto');

  const reconciliation = buildCashReconciliation([
    { ...sale, customer: 'Ana', paymentMethod: 'Efectivo', soldAt: new Date().toISOString() },
  ], [], getLocalDateKey());

  assert.equal(reconciliation.entries.length, 1);
  assert.equal(reconciliation.entries[0].amount, 330000);
  assert.equal(reconciliation.totalsByMethod.Efectivo, 330000);
});

test('a sale deposit and its later balance are separate cash movements', () => {
  const sale = {
    id: 'installment-sale',
    receiptNumber: 'REC-0000010',
    customer: 'ANA PÉREZ',
    customerDocument: '1234567',
    totalAmount: 350000,
    soldAt: '2026-09-29T09:00:00.000Z',
    payments: [
      { id: 'deposit', amount: 150000, paymentMethod: 'Efectivo', paidAt: '2026-09-29T09:00:00.000Z', cashSessionId: 'session-1', receiptNumber: 'REC-0000010', kind: 'initial' },
      { id: 'balance', amount: 200000, paymentMethod: 'Transferencia', paidAt: '2026-09-30T12:00:00.000Z', cashSessionId: 'session-2', receiptNumber: 'REC-0000011', kind: 'collection' },
    ],
  };

  assert.equal(getSalePaidAmount(sale), 350000);
  assert.equal(getSaleBalance(sale), 0);
  assert.equal(getSaleBalance({ ...sale, payments: sale.payments.slice(0, 1) }), 200000);

  const firstDay = buildCashReconciliation([sale], [], '2026-09-29', 'session-1');
  assert.equal(firstDay.totalAmount, 150000);
  assert.equal(firstDay.entries[0].movementType, 'SEÑA');
  assert.equal(firstDay.totalsByMethod.Efectivo, 150000);

  const secondDay = buildCashReconciliation([sale], [], '2026-09-30', 'session-2');
  assert.equal(secondDay.totalAmount, 200000);
  assert.equal(secondDay.entries[0].movementType, 'CANCELACIÓN');
  assert.equal(secondDay.totalsByMethod.Transferencia, 200000);
});

test('sales without payment history remain fully paid for backward compatibility', () => {
  const legacySale = { id: 'legacy-sale', quantity: 1, unitPrice: 350000, soldAt: '2026-09-29T09:00:00.000Z' };
  assert.equal(getSalePaidAmount(legacySale), 350000);
  assert.equal(getSaleBalance(legacySale), 0);
  assert.equal(buildCashReconciliation([legacySale], [], '2026-09-29').totalAmount, 350000);
});

test('a sale with zero received stays fully pending and does not create cash income', () => {
  const unpaidSale = {
    id: 'unpaid-sale',
    totalAmount: 350000,
    soldAt: '2026-09-29T09:00:00.000Z',
    payments: [
      { id: 'zero-payment', amount: 0, paymentMethod: 'Efectivo', paidAt: '2026-09-29T09:00:00.000Z', kind: 'initial' },
    ],
  };
  assert.equal(getSalePaidAmount(unpaidSale), 0);
  assert.equal(getSaleBalance(unpaidSale), 350000);
  assert.equal(buildCashReconciliation([unpaidSale], [], '2026-09-29').totalAmount, 0);
});
