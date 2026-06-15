const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 5178);
const DATA_FILE = path.join(__dirname, 'data.json');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const STATUS_FLOW = ['待分拣', '已分拣', '配送中', '已签收'];

const DEFAULT_CATEGORIES = [
  { id: 1, name: '蔬菜', status: 'active', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 2, name: '肉禽水产', status: 'active', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 3, name: '乳品烘焙', status: 'active', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 4, name: '水果', status: 'active', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 5, name: '粮油调味', status: 'active', createdAt: '2024-01-01T00:00:00.000Z' }
];

function initData() {
  const data = {
    categories: JSON.parse(JSON.stringify(DEFAULT_CATEGORIES)),
    categoryMappings: [],
    suppliers: [
      { id: 1, name: '青禾蔬菜合作社', contactName: '周青', phone: '13800010001', categoryId: 1, category: '蔬菜', settlementCycle: '周结' },
      { id: 2, name: '海湾冷链配送', contactName: '林晓', phone: '13800010002', categoryId: 2, category: '肉禽水产', settlementCycle: '半月结' },
      { id: 3, name: '晨光乳品仓', contactName: '许晨', phone: '13800010003', categoryId: 3, category: '乳品烘焙', settlementCycle: '月结' }
    ],
    products: [
      { id: 1, supplierId: 1, name: '本地番茄 2斤装', categoryId: 1, category: '蔬菜', unit: '份', purchasePrice: 6.80, salePrice: 9.90, stock: 120, minStock: 30, status: 'active' },
      { id: 2, supplierId: 1, name: '有机生菜 500g', categoryId: 1, category: '蔬菜', unit: '份', purchasePrice: 4.20, salePrice: 6.90, stock: 80, minStock: 25, status: 'active' },
      { id: 3, supplierId: 2, name: '冷鲜鸡腿 1kg', categoryId: 2, category: '肉禽水产', unit: '份', purchasePrice: 18.00, salePrice: 25.90, stock: 45, minStock: 20, status: 'active' },
      { id: 4, supplierId: 3, name: '原味酸奶 12杯', categoryId: 3, category: '乳品烘焙', unit: '箱', purchasePrice: 28.00, salePrice: 39.90, stock: 18, minStock: 20, status: 'active' }
    ],
    leaders: [
      { id: 1, name: '李芳', community: '锦绣花园', phone: '13900020001', address: '锦绣花园北门自提点' },
      { id: 2, name: '王敏', community: '星河湾', phone: '13900020002', address: '星河湾 3 栋架空层' }
    ],
    orders: []
  };
  writeData(data);
  return data;
}

function readData() {
  if (!fs.existsSync(DATA_FILE)) {
    return initData();
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!data.categories || !data.categories.length) {
    data.categories = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
  }
  if (!data.categoryMappings) {
    data.categoryMappings = [];
  }
  return data;
}

function getCategoryName(data, categoryId) {
  const category = data.categories.find(c => c.id === Number(categoryId));
  return category ? category.name : '';
}

function getCategoryById(data, categoryId) {
  return data.categories.find(c => c.id === Number(categoryId));
}

function isCategoryActive(data, categoryId) {
  const category = getCategoryById(data, categoryId);
  return category && category.status === 'active';
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function nextId(items) {
  return items.length ? Math.max(...items.map(item => Number(item.id))) + 1 : 1;
}

function enrichOrder(order, data) {
  const leader = data.leaders.find(item => item.id === order.leaderId);
  const items = order.items.map(item => {
    const product = data.products.find(productItem => productItem.id === item.productId);
    return {
      ...item,
      productName: product ? product.name : '未知商品',
      unit: product ? product.unit : ''
    };
  });

  return {
    ...order,
    leaderName: leader ? leader.name : '未知团长',
    community: leader ? leader.community : '',
    address: leader ? leader.address : '',
    items
  };
}

function buildCategoryDistribution(data) {
  const distribution = new Map();
  data.products.forEach(product => {
    const categoryId = product.categoryId;
    const categoryName = getCategoryName(data, categoryId) || product.category || '未分类';
    const current = distribution.get(categoryId) || {
      categoryId,
      categoryName,
      productCount: 0
    };
    current.productCount += 1;
    distribution.set(categoryId, current);
  });
  return Array.from(distribution.values()).sort((a, b) => b.productCount - a.productCount);
}

function buildSummary(data) {
  const pendingOrders = data.orders.filter(order => order.status === '待分拣');
  const activeProducts = data.products.filter(product => product.status === 'active');
  const lowStockProducts = data.products.filter(product => product.stock <= product.minStock);
  const totalSales = data.orders
    .filter(order => order.status !== '已取消')
    .reduce((sum, order) => sum + Number(order.totalAmount), 0);

  return {
    orderCount: data.orders.length,
    pendingPickCount: pendingOrders.length,
    totalSales: Number(totalSales.toFixed(2)),
    activeProductCount: activeProducts.length,
    lowStockCount: lowStockProducts.length,
    categoryDistribution: buildCategoryDistribution(data)
  };
}

function buildPickingList(data) {
  const rows = new Map();

  data.orders
    .filter(order => ['待分拣', '已分拣'].includes(order.status))
    .forEach(order => {
      order.items.forEach(item => {
        const product = data.products.find(productItem => productItem.id === item.productId);
        if (!product) {
          return;
        }
        const categoryName = getCategoryName(data, product.categoryId) || product.category || '未分类';
        const current = rows.get(product.id) || {
          productId: product.id,
          productName: product.name,
          categoryId: product.categoryId || null,
          category: categoryName,
          unit: product.unit,
          quantity: 0,
          orderCount: 0,
          supplierName: ''
        };
        const supplier = data.suppliers.find(supplierItem => supplierItem.id === product.supplierId);
        current.quantity += Number(item.quantity);
        current.orderCount += 1;
        current.supplierName = supplier ? supplier.name : '';
        rows.set(product.id, current);
      });
    });

  return Array.from(rows.values()).sort((a, b) => b.quantity - a.quantity);
}

function buildPickingByCategory(data) {
  const pickingList = buildPickingList(data);
  const categoryMap = new Map();

  pickingList.forEach(item => {
    const categoryId = item.categoryId;
    const current = categoryMap.get(categoryId) || {
      categoryId,
      categoryName: item.category,
      quantity: 0,
      orderCount: 0,
      productCount: 0
    };
    current.quantity += item.quantity;
    current.orderCount += item.orderCount;
    current.productCount += 1;
    categoryMap.set(categoryId, current);
  });

  return Array.from(categoryMap.values()).sort((a, b) => b.quantity - a.quantity);
}

function validateRequired(payload, fields) {
  const missing = fields.filter(field => {
    const value = payload[field];
    return value === undefined || value === null || String(value).trim() === '';
  });
  return missing;
}

function createSupplier(data, payload) {
  const missing = validateRequired(payload, ['name', 'contactName', 'phone', 'categoryId', 'settlementCycle']);
  if (missing.length) {
    throw new Error(`缺少字段：${missing.join(', ')}`);
  }

  const categoryId = Number(payload.categoryId);
  if (!isCategoryActive(data, categoryId)) {
    throw new Error('所选品类不存在或已禁用');
  }

  const supplier = {
    id: nextId(data.suppliers),
    name: String(payload.name).trim(),
    contactName: String(payload.contactName).trim(),
    phone: String(payload.phone).trim(),
    categoryId,
    category: getCategoryName(data, categoryId),
    settlementCycle: String(payload.settlementCycle).trim()
  };
  data.suppliers.push(supplier);
  return supplier;
}

function createProduct(data, payload) {
  const missing = validateRequired(payload, ['supplierId', 'name', 'categoryId', 'unit', 'purchasePrice', 'salePrice', 'stock', 'minStock']);
  if (missing.length) {
    throw new Error(`缺少字段：${missing.join(', ')}`);
  }

  const supplierId = Number(payload.supplierId);
  if (!data.suppliers.some(supplier => supplier.id === supplierId)) {
    throw new Error('供应商不存在');
  }

  const categoryId = Number(payload.categoryId);
  if (!isCategoryActive(data, categoryId)) {
    throw new Error('所选品类不存在或已禁用');
  }

  const product = {
    id: nextId(data.products),
    supplierId,
    name: String(payload.name).trim(),
    categoryId,
    category: getCategoryName(data, categoryId),
    unit: String(payload.unit).trim(),
    purchasePrice: Number(payload.purchasePrice),
    salePrice: Number(payload.salePrice),
    stock: Number(payload.stock),
    minStock: Number(payload.minStock),
    status: payload.status === 'inactive' ? 'inactive' : 'active'
  };

  if ([product.purchasePrice, product.salePrice, product.stock, product.minStock].some(value => Number.isNaN(value))) {
    throw new Error('价格和库存必须是数字');
  }
  data.products.push(product);
  return product;
}

function createLeader(data, payload) {
  const missing = validateRequired(payload, ['name', 'community', 'phone', 'address']);
  if (missing.length) {
    throw new Error(`缺少字段：${missing.join(', ')}`);
  }

  const leader = {
    id: nextId(data.leaders),
    name: String(payload.name).trim(),
    community: String(payload.community).trim(),
    phone: String(payload.phone).trim(),
    address: String(payload.address).trim()
  };
  data.leaders.push(leader);
  return leader;
}

function createOrder(data, payload) {
  const missing = validateRequired(payload, ['leaderId', 'customerName', 'customerPhone', 'pickupTime']);
  if (missing.length) {
    throw new Error(`缺少字段：${missing.join(', ')}`);
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('订单至少需要 1 个商品');
  }

  const leaderId = Number(payload.leaderId);
  if (!data.leaders.some(leader => leader.id === leaderId)) {
    throw new Error('团长不存在');
  }

  const orderItems = payload.items.map(item => {
    const productId = Number(item.productId);
    const quantity = Number(item.quantity);
    const product = data.products.find(productItem => productItem.id === productId);
    if (!product || product.status !== 'active') {
      throw new Error('订单中存在不可售商品');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error('商品数量必须是正整数');
    }
    if (product.stock < quantity) {
      throw new Error(`${product.name} 库存不足`);
    }
    return {
      product,
      quantity,
      unitPrice: Number(product.salePrice)
    };
  });

  orderItems.forEach(item => {
    item.product.stock -= item.quantity;
  });

  const items = orderItems.map(item => ({
    productId: item.product.id,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    subtotal: Number((item.quantity * item.unitPrice).toFixed(2))
  }));
  const totalAmount = items.reduce((sum, item) => sum + item.subtotal, 0);
  const id = nextId(data.orders);
  const order = {
    id,
    orderNo: `FC${new Date().toISOString().slice(0, 10).replace(/-/g, '')}${String(id).padStart(4, '0')}`,
    leaderId,
    customerName: String(payload.customerName).trim(),
    customerPhone: String(payload.customerPhone).trim(),
    pickupTime: String(payload.pickupTime).trim(),
    status: '待分拣',
    totalAmount: Number(totalAmount.toFixed(2)),
    createdAt: new Date().toISOString(),
    items
  };

  data.orders.unshift(order);
  return enrichOrder(order, data);
}

function createCategory(data, payload) {
  const name = String(payload.name || '').trim();
  if (!name) {
    throw new Error('品类名称不能为空');
  }
  if (data.categories.some(c => c.name === name)) {
    throw new Error('品类名称已存在');
  }

  const category = {
    id: nextId(data.categories),
    name,
    status: 'active',
    createdAt: new Date().toISOString()
  };
  data.categories.push(category);
  return category;
}

function toggleCategoryStatus(data, categoryId) {
  const category = getCategoryById(data, categoryId);
  if (!category) {
    throw new Error('品类不存在');
  }
  category.status = category.status === 'active' ? 'disabled' : 'active';
  return category;
}

function migrateCategoryData(data, payload) {
  const mappings = payload.mappings || [];
  let productCount = 0;
  let supplierCount = 0;
  const newMappings = [];

  mappings.forEach(mapping => {
    const sourceText = String(mapping.sourceText || '').trim();
    const targetCategoryId = Number(mapping.targetCategoryId);

    if (!sourceText || !targetCategoryId || !isCategoryActive(data, targetCategoryId)) {
      return;
    }

    const targetCategoryName = getCategoryName(data, targetCategoryId);

    data.products.forEach(product => {
      if (product.category === sourceText && !product.categoryId) {
        product.categoryId = targetCategoryId;
        product.category = targetCategoryName;
        productCount++;
      }
    });

    data.suppliers.forEach(supplier => {
      if (supplier.category === sourceText && !supplier.categoryId) {
        supplier.categoryId = targetCategoryId;
        supplier.category = targetCategoryName;
        supplierCount++;
      }
    });

    const existingMapping = data.categoryMappings.find(m => m.sourceText === sourceText);
    if (!existingMapping) {
      const newMapping = {
        id: nextId(data.categoryMappings),
        sourceText,
        targetCategoryId,
        createdAt: new Date().toISOString()
      };
      data.categoryMappings.push(newMapping);
      newMappings.push(newMapping);
    }
  });

  if (!data.__migrated) {
    data.categories.forEach(category => {
      data.products.forEach(product => {
        if (product.category === category.name && !product.categoryId) {
          product.categoryId = category.id;
          productCount++;
        }
      });
      data.suppliers.forEach(supplier => {
        if (supplier.category === category.name && !supplier.categoryId) {
          supplier.categoryId = category.id;
          supplierCount++;
        }
      });
    });
    data.__migrated = true;
  }

  return {
    productCount,
    supplierCount,
    newMappings
  };
}

function getUnmappedCategories(data) {
  const productCategories = new Set();
  const supplierCategories = new Set();

  data.products.forEach(product => {
    if (!product.categoryId && product.category) {
      productCategories.add(product.category);
    }
  });

  data.suppliers.forEach(supplier => {
    if (!supplier.categoryId && supplier.category) {
      supplierCategories.add(supplier.category);
    }
  });

  const allCategories = new Set([...productCategories, ...supplierCategories]);

  return Array.from(allCategories).map(name => ({
    name,
    productCount: data.products.filter(p => p.category === name && !p.categoryId).length,
    supplierCount: data.suppliers.filter(s => s.category === name && !s.categoryId).length
  })).sort((a, b) => b.productCount - a.productCount);
}

function advanceOrder(data, orderId) {
  const order = data.orders.find(item => item.id === orderId);
  if (!order) {
    throw new Error('订单不存在');
  }
  const index = STATUS_FLOW.indexOf(order.status);
  if (index === -1 || index === STATUS_FLOW.length - 1) {
    return enrichOrder(order, data);
  }
  order.status = STATUS_FLOW[index + 1];
  return enrichOrder(order, data);
}

function sendStatic(req, res, pathname) {
  const normalizedPath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(FRONTEND_DIR, normalizedPath));
  if (!filePath.startsWith(FRONTEND_DIR)) {
    sendError(res, 403, '禁止访问');
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendError(res, 404, '文件不存在');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const typeMap = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8'
    };
    res.writeHead(200, { 'Content-Type': typeMap[ext] || 'text/plain; charset=utf-8' });
    res.end(content);
  });
}

async function handleApi(req, res, pathname) {
  try {
    const data = readData();

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      sendJson(res, 200, {
        categories: data.categories,
        categoryMappings: data.categoryMappings,
        suppliers: data.suppliers,
        products: data.products,
        leaders: data.leaders,
        orders: data.orders.map(order => enrichOrder(order, data)),
        summary: buildSummary(data),
        pickingList: buildPickingList(data),
        pickingByCategory: buildPickingByCategory(data)
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/summary') {
      sendJson(res, 200, buildSummary(data));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/categories') {
      sendJson(res, 200, data.categories);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/categories') {
      const payload = await parseBody(req);
      const category = createCategory(data, payload);
      writeData(data);
      sendJson(res, 201, category);
      return;
    }

    const categoryToggleMatch = pathname.match(/^\/api\/categories\/(\d+)\/toggle$/);
    if (req.method === 'PATCH' && categoryToggleMatch) {
      const category = toggleCategoryStatus(data, Number(categoryToggleMatch[1]));
      writeData(data);
      sendJson(res, 200, category);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/categories/unmapped') {
      sendJson(res, 200, getUnmappedCategories(data));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/categories/migrate') {
      const payload = await parseBody(req);
      const result = migrateCategoryData(data, payload);
      writeData(data);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/picking-by-category') {
      sendJson(res, 200, buildPickingByCategory(data));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/suppliers') {
      const payload = await parseBody(req);
      const supplier = createSupplier(data, payload);
      writeData(data);
      sendJson(res, 201, supplier);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/products') {
      const payload = await parseBody(req);
      const product = createProduct(data, payload);
      writeData(data);
      sendJson(res, 201, product);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/leaders') {
      const payload = await parseBody(req);
      const leader = createLeader(data, payload);
      writeData(data);
      sendJson(res, 201, leader);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/orders') {
      const payload = await parseBody(req);
      const order = createOrder(data, payload);
      writeData(data);
      sendJson(res, 201, order);
      return;
    }

    const advanceMatch = pathname.match(/^\/api\/orders\/(\d+)\/advance$/);
    if (req.method === 'PATCH' && advanceMatch) {
      const order = advanceOrder(data, Number(advanceMatch[1]));
      writeData(data);
      sendJson(res, 200, order);
      return;
    }

    sendError(res, 404, '接口不存在');
  } catch (error) {
    sendError(res, 400, error.message || '请求处理失败');
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url.pathname);
    return;
  }
  sendStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`rw-freshchain running at http://localhost:${PORT}`);
});
