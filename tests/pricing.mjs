// 在项目根目录执行 node --test tests/pricing.mjs（Node.js 22.7+）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, money, unitPrice, cnyMoney, validRate, CNY_REFERENCE } from '../public/pricing.js';

const order = (weight, pack, qty) => ({ weight, pack, qty });

test('15 种综合单价，单位为分', () => {
  const prices = ['own', 'bag', 'wrap', 'column', 'box'].map(pack =>
    ['S', 'M', 'L'].map(weight => unitPrice(weight, pack)));
  assert.deepEqual(prices, [
    [60, 80, 100], [80, 100, 120], [90, 110, 130], [120, 140, 160], [180, 200, 220],
  ]);
});

test('1000 单的出库费用', () => {
  for (const [weight, pack, amount] of [['S', 'bag', '800.00'], ['M', 'wrap', '1,100.00'], ['L', 'box', '2,200.00']]) {
    assert.equal(money(calculate({ orders: [order(weight, pack, 1000)] }).total), amount);
  }
});

test('三组订单与所有增值服务、仓储费用同时汇总', () => {
  const orders = [order('S', 'bag', 1000), order('M', 'wrap', 2000), order('L', 'box', 500)];
  const services = { shelf: 1000, returns: 100, label: 1, repack: 2, pickup: 3 };
  const result = calculate({ orders, services, volume: '1.2', age: 85, days: 10 });
  assert.deepEqual(result.orders.map(line => [line.unit, line.subtotal]), [[80, 80000], [110, 220000], [220, 110000]]);
  assert.equal(result.outbound, 410000);
  assert.equal(result.shelf, 10000);
  assert.equal(result.returns, 20000);
  assert.equal(result.other, 225);
  assert.equal(result.storage, 1800);
  assert.equal(money(result.total), '4,420.25');
});

test('1 CBM 库存按每段实际天数计算，含各边界前后', () => {
  for (const [days, rm] of [[0, 0], [30, 0], [31, 1], [60, 30], [90, 60], [91, 62], [180, 240], [181, 245], [200, 340]]) {
    assert.equal(calculate({ volume: 1, days }).storage, rm * 100);
  }
});

test('当前库龄只确定起算日，未来 10 天跨两段', () => {
  const result = calculate({ volume: '1', age: 85, days: 10 });
  assert.deepEqual(result.breakdown, [
    { from: 86, to: 90, days: 5, rate: 100, subtotal: 500 },
    { from: 91, to: 95, days: 5, rate: 200, subtotal: 1000 },
  ]);
  assert.equal(result.total, 1500);
  assert.equal(calculate({ volume: '1', age: 200, days: 0 }).total, 0);
});

test('跨越全部费率区间时，分段恰好覆盖计费天数', () => {
  for (const age of [0, 1, 29, 30, 89, 90, 179, 180, 230]) {
    for (const days of [1, 30, 61, 180, 210]) {
      let expected = 0;
      for (let d = age + 1; d <= age + days; d++) expected += d <= 30 ? 0 : d <= 90 ? 100 : d <= 180 ? 200 : 500;
      const { storage, breakdown } = calculate({ age, days, volume: 1 });
      assert.equal(storage, expected);
      assert.equal(breakdown.reduce((total, part) => total + part.days, 0), days);
    }
  }
});

test('体积支持小数与空值，精确四舍五入到分', () => {
  for (const [volume, cents] of [['', 0], ['.5', 50], ['1.', 100], ['0.145', 15], ['0.14499999999999999', 14]]) {
    assert.equal(calculate({ volume, age: 30, days: 1 }).storage, cents);
  }
  const { storage, breakdown } = calculate({ volume: '0.002', age: 89, days: 2 });
  assert.equal(storage, 1);
  assert.equal(breakdown.reduce((sum, part) => sum + part.subtotal, 0), storage);
});

test('重置、零数量、金额格式及大数边界', () => {
  assert.equal(money(calculate({}).total), '0.00');
  assert.equal(money(1), '0.01');
  assert.equal(money(Number.MAX_SAFE_INTEGER), '90,071,992,547,409.91');
  assert.equal(calculate({ orders: [order('S', 'bag', 0)] }).total, 0);
  assert.equal(calculate({ volume: '999999999', age: 999999999, days: 1 }).storage, 499999999500);
  assert.equal(calculate({ services: { returns: 999999999 } }).returns, 199999999800);
});

test('拒绝无效数量、天数、费率、体积及超出精度上限的合计', () => {
  for (const value of [-1, 0.1, '1.2', '5e2', NaN, Infinity, 1_000_000_000]) {
    assert.throws(() => calculate({ orders: [order('S', 'bag', value)] }), RangeError);
    assert.throws(() => calculate({ services: { shelf: value } }), RangeError);
    assert.throws(() => calculate({ age: value }), RangeError);
    assert.throws(() => calculate({ days: value }), RangeError);
  }
  for (const volume of ['-1', '.', '1..2', '1a', '999999999.00000001', 1_000_000_000]) {
    assert.throws(() => calculate({ volume }), RangeError);
  }
  assert.throws(() => unitPrice('XL', 'bag'), RangeError);
  assert.throws(() => unitPrice('M', 'bag+wrap'), RangeError);
  assert.throws(() => calculate({ volume: '999999999', days: 999999999 }), RangeError);
});

test('人民币汇率校验与整数分换算', () => {
  assert.equal(validRate(CNY_REFERENCE.rate), true);
  for (const value of ['0', '0.0', '-2', '1,2', '', '1e3', '100', '1.1234567', 'NaN']) {
    assert.equal(validRate(value), false);
    assert.throws(() => cnyMoney(100, value), RangeError);
  }
  assert.equal(cnyMoney(1, '1.5'), '0.02');
  assert.equal(cnyMoney(80, '1.6033'), '1.28');
  assert.equal(cnyMoney(80000, '1.6033'), '1,282.64');
  assert.equal(cnyMoney(410000, '1.6'), '6,560.00');
  assert.equal(cnyMoney(1500, '1.6'), '24.00');
  assert.equal(cnyMoney(0, '1.6'), '0.00');
  assert.equal(cnyMoney(Number.MAX_SAFE_INTEGER, '2'), '180,143,985,094,819.82');
});
