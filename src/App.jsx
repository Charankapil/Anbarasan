import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { browserLocalPersistence, onAuthStateChanged, setPersistence, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { addDoc, collection, deleteDoc, doc, getDocs, limit, orderBy, query, updateDoc } from 'firebase/firestore'
import QRCode from 'qrcode'
import { auth, db, isFirebaseConfigured, isOfflineDesktopBuild } from './firebase'
import companyLogo from './assets/SK-LOGO.png'
import './App.css'

let lastModuleSyncError = ''

function announceModuleSyncMessage(message) {
  lastModuleSyncError = message
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ske-module-sync-error', { detail: message }))
  }
}

function announceModuleSyncError(error, key) {
  const reason = error?.message || 'Unknown file error.'
  const message = key
    ? `Could not save ${key} module data to the bill folder: ${reason}`
    : `Could not create or synchronize module folders in the bill folder: ${reason}`
  announceModuleSyncMessage(message)
}

function collectModuleData() {
  const moduleData = {}
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (!key || !key.startsWith('ske-') || key === 'ske-active-page' || key === 'ske-authenticated') continue
    const value = localStorage.getItem(key)
    if (value !== null) moduleData[key] = value
  }
  return moduleData
}

if (typeof window !== 'undefined' && window.offlineFiles && window.Storage) {
  const storagePrototype = window.Storage.prototype
  if (!storagePrototype.__skeModuleSyncInstalled) {
    const originalSetItem = storagePrototype.setItem
    storagePrototype.setItem = function (key, value) {
      originalSetItem.call(this, key, value)
      const moduleKey = String(key)
      if (this === window.localStorage && moduleKey.startsWith('ske-') &&
        moduleKey !== 'ske-active-page' && moduleKey !== 'ske-authenticated') {
        window.offlineFiles.syncModuleData({ [moduleKey]: String(value) })
          .catch((error) => announceModuleSyncError(error, moduleKey))
      }
    }
    storagePrototype.__skeModuleSyncInstalled = true
  }
}

// Older versions gave every new product in one purchase the same id. Give each
// repeated id a new one (the first product keeps its id, so old bills still match).
function repairDuplicateProductIds() {
  try {
    const products = JSON.parse(localStorage.getItem('ske-products') || 'null')
    if (!Array.isArray(products)) return
    const usedIds = new Set(products.map((product) => product.id))
    const seenIds = new Set()
    let repaired = false
    const nextProducts = products.map((product) => {
      if (!seenIds.has(product.id)) {
        seenIds.add(product.id)
        return product
      }
      let suffix = 2
      while (usedIds.has(`${product.id}-${suffix}`)) suffix += 1
      const id = `${product.id}-${suffix}`
      usedIds.add(id)
      seenIds.add(id)
      repaired = true
      return { ...product, id }
    })
    if (repaired) localStorage.setItem('ske-products', JSON.stringify(nextProducts))
  } catch (error) {
    console.error('Could not check saved products for repeated ids:', error)
  }
}

if (typeof window !== 'undefined' && window.localStorage) repairDuplicateProductIds()

const icons = {
  grid: 'M3 3h7v7H3V3zm11 0h7v7h-7V3zM3 14h7v7H3v-7zm11 0h7v7h-7v-7z',
  products: 'M20 7l-8-4-8 4 8 4 8-4zM4 7v10l8 4 8-4V7M12 11v10',
  customers: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm13 10v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75',
  invoice: 'M14 2H6a2 2 0 00-2 2v16l4-2 4 2 4-2 4 2V8l-6-6zm0 0v6h6M8 13h8M8 17h5',
  payments: 'M3 5h18v14H3V5zm0 4h18M7 15h3',
  reports: 'M4 19V9m5 10V5m5 14v-7m5 7V3',
  settings: 'M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zm7.4-3.5c0-.5-.05-1-.15-1.45l2-1.55-2-3.46-2.5 1a7.3 7.3 0 00-2.5-1.45L14 2h-4l-.25 3.09a7.3 7.3 0 00-2.5 1.45l-2.5-1-2 3.46 2 1.55A7.5 7.5 0 004.6 12c0 .5.05 1 .15 1.45l-2 1.55 2 3.46 2.5-1a7.3 7.3 0 002.5 1.45L10 22h4l.25-3.09a7.3 7.3 0 002.5-1.45l2.5 1 2-3.46-2-1.55c.1-.45.15-.95.15-1.45z',
  logout: 'M10 17l5-5-5-5m5 5H3m11-9h7v18h-7',
  search: 'M21 21l-4.35-4.35M19 11a8 8 0 11-16 0 8 8 0 0116 0z',
  bell: 'M18 8a6 6 0 00-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9zm-8 13h4',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  box: 'M21 8l-9-5-9 5 9 5 9-5zm-18 0v9l9 5 9-5V8M12 13v9',
  rupee: 'M6 3h12M6 8h12M6 13h5a5 5 0 100 10H6l8-10',
  user: 'M20 21a8 8 0 10-16 0M12 11a4 4 0 100-8 4 4 0 000 8z',
  chevron: 'M9 18l6-6-6-6',
  calendar: 'M3 5h18v16H3V5zm0 6h18M8 3v4m8-4v4',
}

function Icon({ name, size = 20 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  )
}

function CompanyLogo({ small = false }) {
  return (
    <img
      className={small ? 'company-logo small' : 'company-logo'}
      src={companyLogo}
      alt="Shree Krishna Enterprise"
    />
  )
}

const menuItems = [
  ['grid', 'Dashboard'],
  ['products', 'Products'],
  ['customers', 'Suppliers'],
  ['invoice', 'Purchases'],
  ['payments', 'Supplier Payment'],
  ['customers', 'Customers'],
  ['invoice', 'Invoices'],
  ['payments', 'Payments'],
  ['reports', 'GST & Stock Reports'],
  ['user', 'Users & Roles'],
  ['reports', 'Reports'],
  ['settings', 'Settings'],
]

const applicationSections = [
  'Dashboard', 'Suppliers', 'Products', 'Purchases', 'New Bill', 'Supplier Payment',
  'Customers', 'Bill History', 'GST & Stock Reports', 'Users & Roles', 'Settings',
  'Invoices', 'Payments', 'Reports',
]

const initialProducts = [
  { id: 'demo-1', name: 'PVC Pipe 4 inch', sku: 'PVC-001', hsn: '391723', category: 'Pipes', purchasePrice: 420, salePrice: 520, stock: 245, gst: 18 },
  { id: 'demo-2', name: 'Copper Fittings', sku: 'COP-114', hsn: '741220', category: 'Fittings', purchasePrice: 180, salePrice: 240, stock: 18, gst: 18 },
  { id: 'demo-3', name: 'Water Tank 1000L', sku: 'TANK-1000', hsn: '392510', category: 'Tanks', purchasePrice: 7200, salePrice: 8900, stock: 12, gst: 18 },
  { id: 'demo-4', name: 'Ball Valve 1 inch', sku: 'VAL-045', hsn: '848180', category: 'Valves', purchasePrice: 310, salePrice: 420, stock: 86, gst: 18 },
  { id: 'demo-5', name: 'CPVC Pipe 1 inch', sku: 'CPVC-201', hsn: '391723', category: 'Pipes', purchasePrice: 95, salePrice: 140, stock: 320, gst: 18 },
]

function ProductInventory() {
  const [products, setProducts] = useState(() => {
    const saved = localStorage.getItem('ske-products')
    if (!saved) return initialProducts
    try { return JSON.parse(saved) } catch { return initialProducts }
  })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isFirebaseConfigured || !db) return

    async function loadProducts() {
      try {
        const snapshot = await getDocs(collection(db, 'products'))
        if (!snapshot.empty) {
          const data = snapshot.docs.map((document) => {
            const product = document.data()
            return {
              id: document.id,
              name: product.name || '',
              sku: product.sku || '',
              hsn: product.hsn || '',
              category: product.category || 'General',
              purchasePrice: Number(product.purchasePrice || 0),
              salePrice: Number(product.salePrice || 0),
              stock: Number(product.stock || 0),
              gst: Number(product.gst || 0),
            }
          })
          setProducts(data)
        }
      } catch {
        setError('Firestore unavailable. Using local inventory.')
      }
    }

    loadProducts()
  }, [])

  useEffect(() => {
    localStorage.setItem('ske-products', JSON.stringify(products))
  }, [products])

  function openAdd() {
    setEditing(null)
    setError('')
    setModalOpen(true)
  }

  function openEdit(product) {
    setEditing(product)
    setError('')
    setModalOpen(true)
  }

  async function saveProduct(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const product = {
      name: String(form.get('name')).trim(),
      sku: String(form.get('sku')).trim().toUpperCase(),
      hsn: String(form.get('hsn')).trim(),
      category: String(form.get('category')).trim(),
      purchasePrice: Number(form.get('purchasePrice')),
      salePrice: Number(form.get('salePrice')),
      stock: Number(form.get('stock')),
      gst: Number(form.get('gst')),
    }
    if (!product.name || !product.sku || product.stock < 0 || product.purchasePrice < 0 || product.salePrice < 0) {
      setError('Enter valid product details and non-negative values.')
      return
    }

    if (editing) {
      setProducts((current) => current.map((item) => item.id === editing.id ? { ...item, ...product } : item))
      if (isFirebaseConfigured && db && !editing.id.startsWith('demo-')) {
        try { await updateDoc(doc(db, 'products', editing.id), product) } catch { setError('Saved locally. Could not update Firestore.') }
      }
    } else {
      let id = `local-${Date.now()}`
      if (isFirebaseConfigured && db) {
        try {
          const reference = await addDoc(collection(db, 'products'), product)
          id = reference.id
        } catch {
          setError('Saved locally. Could not add to Firestore.')
        }
      }
      setProducts((current) => [...current, { id, ...product }])
    }
    setModalOpen(false)
  }

  async function deleteProduct(product) {
    if (!window.confirm(`Delete ${product.name}?`)) return
    setProducts((current) => current.filter((item) => item.id !== product.id))
    if (isFirebaseConfigured && db && !product.id.startsWith('demo-') && !product.id.startsWith('local-')) {
      try { await deleteDoc(doc(db, 'products', product.id)) } catch { setError('Deleted locally. Could not update Firestore.') }
    }
  }

  const categories = ['All', ...new Set(products.map((product) => product.category))]
  const filtered = products.filter((product) => {
    const matchesSearch = `${product.name} ${product.sku} ${product.hsn || ''} ${product.category}`.toLowerCase().includes(search.toLowerCase())
    return matchesSearch && (category === 'All' || product.category === category)
  })

  const totalStock = products.reduce((sum, product) => sum + product.stock, 0)
  const lowStock = products.filter((product) => product.stock <= 20).length

  return (
    <>
      <div className="inventory-stats">
        <article><span>Total Products</span><strong>{products.length}</strong></article>
        <article><span>Total Units</span><strong>{totalStock}</strong></article>
        <article><span>Low Stock</span><strong className="amber-text">{lowStock}</strong></article>
        <article><span>Categories</span><strong>{categories.length - 1}</strong></article>
      </div>

      <article className="panel inventory-panel">
        <div className="inventory-toolbar">
          <div className="inventory-search"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product or SKU..." /></div>
          <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter category">
            {categories.map((item) => <option key={item}>{item}</option>)}
          </select>
          <button type="button" className="primary-button" onClick={openAdd}><Icon name="plus" size={17} />Add Product</button>
        </div>

        {error && <p className="inventory-error" role="alert">{error}</p>}
        <div className="table-wrap">
          <table className="inventory-table">
            <thead><tr><th>PRODUCT</th><th>SKU</th><th>HSN</th><th>CATEGORY</th><th>PURCHASE</th><th>SALE</th><th>STOCK</th><th>GST</th><th>ACTIONS</th></tr></thead>
            <tbody>
              {filtered.map((product) => (
                <tr key={product.id}>
                  <td><strong>{product.name}</strong></td>
                  <td>{product.sku}</td>
                  <td>{product.hsn || '-'}</td>
                  <td>{product.category}</td>
                  <td>₹{product.purchasePrice.toLocaleString('en-IN')}</td>
                  <td>₹{product.salePrice.toLocaleString('en-IN')}</td>
                  <td><span className={product.stock <= 20 ? 'stock-badge low' : 'stock-badge'}>{product.stock}</span></td>
                  <td>{product.gst}%</td>
                  <td><div className="row-actions"><button type="button" onClick={() => openEdit(product)} aria-label={`Edit ${product.name}`}>Edit</button><button type="button" className="delete" onClick={() => deleteProduct(product)} aria-label={`Delete ${product.name}`}>Delete</button></div></td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan="9" className="empty-state">No products found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
            <div className="modal-heading"><div><span>{editing ? 'Update inventory' : 'New inventory item'}</span><h2 id="product-modal-title">{editing ? 'Edit Product' : 'Add Product'}</h2></div><button type="button" onClick={() => setModalOpen(false)} aria-label="Close">×</button></div>
            <form onSubmit={saveProduct}>
              <div className="form-grid">
                <label>Product Name<input name="name" defaultValue={editing?.name || ''} required /></label>
                <label>SKU<input name="sku" defaultValue={editing?.sku || ''} required /></label>
                <label>HSN Code<input name="hsn" defaultValue={editing?.hsn || ''} placeholder="391723" /></label>
                <label>Category<input name="category" defaultValue={editing?.category || ''} placeholder="Pipes" required /></label>
                <label>Stock Quantity<input name="stock" type="number" min="0" defaultValue={editing?.stock ?? 0} required /></label>
                <label>Purchase Price<input name="purchasePrice" type="number" min="0" step="0.01" defaultValue={editing?.purchasePrice ?? 0} required /></label>
                <label>Sale Price<input name="salePrice" type="number" min="0" step="0.01" defaultValue={editing?.salePrice ?? 0} required /></label>
                <label>GST %<select name="gst" defaultValue={editing?.gst ?? 18}><option value="0">0%</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="modal-actions"><button type="button" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="primary-button">{editing ? 'Save Changes' : 'Add Product'}</button></div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}

const initialCustomers = [
  { id: 'customer-1', name: 'Om Builders', phone: '9876543210', email: 'om@builders.com', gst: '33AABCO1234A1Z5', address: 'Anna Nagar, Chennai', state: 'Tamil Nadu' },
  { id: 'customer-2', name: 'Shiva Traders', phone: '9123456780', email: 'sales@shivatraders.com', gst: '33AABCS5678B1Z2', address: 'Kamarajar Road, Madurai', state: 'Tamil Nadu' },
  { id: 'customer-3', name: 'Royal Constructions', phone: '9000012345', email: 'accounts@royalbuild.com', gst: '33AABCR9012C1Z8', address: 'T Nagar, Chennai', state: 'Tamil Nadu' },
]

const stateByCode = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
}
const stateOptions = Object.entries(stateByCode).sort(([first], [second]) => first.localeCompare(second))
const sellerStateCode = '33'

function findStateCode(stateName) {
  const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z]/g, '')
  return stateOptions.find(([, name]) => normalize(name) === normalize(stateName))?.[0] || ''
}

// Empty when the state is not known, so the bill asks for it instead of guessing.
function getCustomerStateCode(customer) {
  const gstinCode = String(customer.gst || customer.gstin || '').trim().slice(0, 2)
  return findStateCode(customer.state) || (stateByCode[gstinCode] ? gstinCode : '')
}

function createNextCustomerCode(customers) {
  const highestId = customers.reduce((highest, customer) => {
    const match = String(customer.customerCode || '').match(/^CUS-(\d+)$/i)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `CUS-${String(highestId + 1).padStart(4, '0')}`
}

function getBillStockRestoration(invoices) {
  const quantities = new Map()
  invoices.forEach((invoice) => {
    const stockWasDeducted = invoice.stockDeducted === true ||
      (invoice.stockDeducted === undefined && (invoice.supplyType || String(invoice.id || '').startsWith('invoice-')))
    if (!stockWasDeducted) return

    const invoiceItems = invoice.items || []
    invoiceItems.forEach((item) => {
      if (!item.productId) return
      quantities.set(item.productId, (quantities.get(item.productId) || 0) + Number(item.quantity || 0))
    })
  })
  return quantities
}

function addRestoredStock(products, quantities) {
  return products.map((product) => {
    const quantity = quantities.get(product.id) || 0
    return quantity ? { ...product, stock: Number(product.stock || 0) + quantity } : product
  })
}

async function syncProductStockToFirestore(products, quantities) {
  if (!isFirebaseConfigured || !db) return
  const updates = [...quantities.entries()]
    .map(([productId]) => products.find((product) => product.id === productId))
    .filter((product) => product && !['demo-', 'local-', 'product-'].some((prefix) => product.id.startsWith(prefix)))
    .map((product) => updateDoc(doc(db, 'products', product.id), { stock: Number(product.stock || 0) }))
  await Promise.all(updates)
}

function CustomerManagement({ isAdmin }) {
  const [customers, setCustomers] = useState(() => {
    const saved = localStorage.getItem('ske-customers')
    if (!saved) return initialCustomers
    try { return JSON.parse(saved) } catch { return initialCustomers }
  })
  const [deletedCustomers, setDeletedCustomers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-deleted-customers') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [showDeletedCustomers, setShowDeletedCustomers] = useState(false)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')
  const [newCustomerCode, setNewCustomerCode] = useState('')

  useEffect(() => {
    if (!isFirebaseConfigured || !db) return

    async function loadCustomers() {
      try {
        const snapshot = await getDocs(collection(db, 'customers'))
        if (!snapshot.empty) {
          const firestoreCustomers = snapshot.docs.map((document) => ({
            id: document.id,
            customerCode: document.data().customerCode || document.id,
            name: document.data().name || '',
            phone: document.data().phone || '',
            email: document.data().email || '',
            gst: document.data().gst || '',
            address: document.data().address || '',
            state: document.data().state || '',
          }))
          setCustomers((current) => {
            const firestoreNames = new Set(firestoreCustomers.map((customer) => customer.name.trim().toLowerCase()))
            const localCustomers = current.filter((customer) =>
              customer.id.startsWith('local-customer-') &&
              !firestoreNames.has(customer.name.trim().toLowerCase()),
            )
            return [...firestoreCustomers, ...localCustomers]
          })
        }
      } catch {
        setError('Firestore unavailable. Using local customer records.')
      }
    }

    loadCustomers()
  }, [])

  useEffect(() => {
    localStorage.setItem('ske-customers', JSON.stringify(customers))
  }, [customers])

  useEffect(() => {
    localStorage.setItem('ske-deleted-customers', JSON.stringify(deletedCustomers))
  }, [deletedCustomers])

  function openAddCustomer() {
    setNewCustomerCode(createNextCustomerCode(customers))
    setEditing(null)
    setError('')
    setModalOpen(true)
  }

  async function saveCustomer(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const customer = {
      customerCode: String(form.get('customerCode') || '').trim(),
      name: String(form.get('name')).trim(),
      phone: String(form.get('phone')).trim(),
      email: String(form.get('email')).trim(),
      gst: String(form.get('gst')).trim().toUpperCase(),
      address: String(form.get('address')).trim(),
      state: String(form.get('state')).trim(),
    }
    if (!customer.name || !customer.phone) {
      setError('Customer name and phone number are required.')
      return
    }

    if (editing) {
      setCustomers((current) => current.map((item) => item.id === editing.id ? { ...item, ...customer } : item))
      if (isFirebaseConfigured && db && !editing.id.startsWith('customer-')) {
        try { await updateDoc(doc(db, 'customers', editing.id), customer) } catch { setError('Saved locally. Could not update Firestore.') }
      }
    } else {
      let id = `local-customer-${Date.now()}`
      if (isFirebaseConfigured && db) {
        try {
          const reference = await addDoc(collection(db, 'customers'), customer)
          id = reference.id
        } catch {
          setError('Saved locally. Could not add to Firestore.')
        }
      }
      setCustomers((current) => [...current, { id, ...customer }])
    }
    setModalOpen(false)
  }

  async function deleteCustomer(customer) {
    if (!window.confirm(`Delete ${customer.name}? Their bills are kept in Bill History.`)) return

    setError('')
    setDeletedCustomers((current) => [{
      archiveId: `${customer.id}-${Date.now()}`,
      archivedAt: new Date().toISOString(),
      customer: { ...customer },
    }, ...current])
    setCustomers((current) => current.filter((item) => item.id !== customer.id))

    if (isFirebaseConfigured && db && !customer.id.startsWith('local-customer-')) {
      try {
        await deleteDoc(doc(db, 'customers', customer.id))
      } catch {
        setError('Customer was deleted locally, but Firestore could not be synchronized.')
      }
    }
  }

  async function restoreDeletedCustomer(archivedCustomer) {
    setError('')
    let restoredCustomer = { ...archivedCustomer.customer }

    if (isFirebaseConfigured && db && !restoredCustomer.id.startsWith('local-customer-')) {
      try {
        const { customerCode, name, phone, email, gst, address, state } = restoredCustomer
        const reference = await addDoc(collection(db, 'customers'), {
          customerCode, name, phone, email, gst, address, state,
        })
        restoredCustomer = { ...restoredCustomer, id: reference.id }
      } catch {
        restoredCustomer = { ...restoredCustomer, id: `local-customer-${Date.now()}` }
        setError('Customer restored locally, but could not be synchronized to Firestore.')
      }
    }

    setCustomers((current) => current.some((customer) => customer.id === restoredCustomer.id)
      ? current
      : [restoredCustomer, ...current])
    setDeletedCustomers((current) => current.filter((item) => item.archiveId !== archivedCustomer.archiveId))
  }

  function removeDeletedCustomer(archivedCustomer) {
    if (!isAdmin) return
    const customer = archivedCustomer.customer
    if (!window.confirm(`Permanently remove ${customer.name}'s details? Their bills are kept in Bill History.`)) return
    setError('')
    setDeletedCustomers((current) => current.filter((item) => item.archiveId !== archivedCustomer.archiveId))
  }

  const filtered = customers.filter((customer) =>
    `${customer.customerCode || ''} ${customer.name} ${customer.phone} ${customer.email} ${customer.gst} ${customer.address}`.toLowerCase().includes(search.toLowerCase()),
  )
  const filteredDeletedCustomers = deletedCustomers
    .filter(({ customer }) =>
      `${customer.customerCode || ''} ${customer.name} ${customer.phone} ${customer.email} ${customer.gst} ${customer.address}`.toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) => a.customer.name.localeCompare(b.customer.name))

  return (
    <>
      <div className="inventory-stats customer-stats">
        <article><span>Total Customers</span><strong>{customers.length}</strong></article>
        <article><span>With GST Details</span><strong>{customers.filter((customer) => customer.gst).length}</strong></article>
        <article><span>States Covered</span><strong>{new Set(customers.map((customer) => customer.state).filter(Boolean)).size}</strong></article>
        <article><span>Search Results</span><strong>{filtered.length}</strong></article>
      </div>

      <article className="panel inventory-panel">
        <div className="inventory-toolbar">
          <div className="inventory-search customer-search">
            <Icon name="search" size={17} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${showDeletedCustomers ? 'deleted ' : ''}name, phone, GST or address...`} />
          </div>
          <button type="button" className="secondary-button" onClick={() => setShowDeletedCustomers((current) => !current)}>
            {showDeletedCustomers ? 'Back to Customers' : `Deleted Customers (${deletedCustomers.length})`}
          </button>
          {!showDeletedCustomers && <button type="button" className="primary-button" onClick={openAddCustomer}>
            <Icon name="plus" size={17} />Add Customer
          </button>}
        </div>
        {error && <p className="inventory-error" role="alert">{error}</p>}
        {showDeletedCustomers && <p className="inventory-error">Restore returns the customer details. Bills are always kept in Bill History, even after a customer is deleted.</p>}
        <div className="table-wrap">
          <table className="inventory-table customer-table">
            <thead><tr>
              <th>CUSTOMER</th><th>PHONE</th><th>EMAIL</th><th>GST NUMBER</th><th>ADDRESS</th>
              {showDeletedCustomers && <th>DELETED ON</th>}
              <th>ACTIONS</th>
            </tr></thead>
            <tbody>
              {!showDeletedCustomers && filtered.map((customer) => (
                <tr key={customer.id}>
                  <td><strong>{customer.name}</strong><span className="customer-state">{customer.state || 'No state'}</span></td>
                  <td>{customer.phone}</td>
                  <td>{customer.email || '-'}</td>
                  <td>{customer.gst || '-'}</td>
                  <td>{customer.address || '-'}</td>
                  <td><div className="row-actions">
                    <button type="button" onClick={() => { setEditing(customer); setError(''); setModalOpen(true) }}>Edit</button>
                    <button type="button" className="delete" onClick={() => deleteCustomer(customer)}>Delete</button>
                  </div></td>
                </tr>
              ))}
              {showDeletedCustomers && filteredDeletedCustomers.map(({ archiveId, archivedAt, customer }) => (
                <tr key={archiveId}>
                  <td><strong>{customer.name}</strong><span className="customer-state">{customer.state || 'No state'}</span></td>
                  <td>{customer.phone}</td>
                  <td>{customer.email || '-'}</td>
                  <td>{customer.gst || '-'}</td>
                  <td>{customer.address || '-'}</td>
                  <td>{new Date(archivedAt).toLocaleDateString()}</td>
                  <td><div className="row-actions">
                    <button type="button" onClick={() => restoreDeletedCustomer({ archiveId, customer })}>Restore</button>
                    {isAdmin && <button type="button" className="delete" onClick={() => removeDeletedCustomer({ archiveId, customer })}>Remove</button>}
                  </div></td>
                </tr>
              ))}
              {showDeletedCustomers && filteredDeletedCustomers.length === 0 && <tr><td colSpan="7" className="empty-state">No deleted customers found</td></tr>}
              {!showDeletedCustomers && filtered.length === 0 && <tr><td colSpan="6" className="empty-state">No customers found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="customer-modal-title">
            <div className="modal-heading">
              <div><span>{editing ? 'Update customer details' : 'New customer record'}</span><h2 id="customer-modal-title">{editing ? 'Edit Customer' : 'Add Customer'}</h2></div>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close">×</button>
            </div>
            <form onSubmit={saveCustomer}>
              <div className="form-grid">
                <label>Customer ID<input name="customerCode" value={editing?.customerCode || editing?.id || newCustomerCode} readOnly /></label>
                <label>Customer Name<input name="name" defaultValue={editing?.name || ''} required /></label>
                <label>Phone Number<input name="phone" defaultValue={editing?.phone || ''} required /></label>
                <label>Email<input name="email" type="email" defaultValue={editing?.email || ''} /></label>
                <label>GST Number<input name="gst" defaultValue={editing?.gst || ''} placeholder="33AAAAA0000A1Z5" /></label>
                <label>State<select name="state" defaultValue={editing ? stateByCode[getCustomerStateCode(editing)] || '' : stateByCode[sellerStateCode]}><option value="">Select state</option>{stateOptions.map(([code, name]) => <option key={code} value={name}>{name}</option>)}</select></label>
                <label>Address<input name="address" defaultValue={editing?.address || ''} /></label>
              </div>
              {error && <p className="form-error">{error}</p>}
              <div className="modal-actions">
                <button type="button" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button">{editing ? 'Save Changes' : 'Add Customer'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}

const formatCurrency = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const formatBillCurrency = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function amountInWords(value) {
  const totalPaise = Math.round(roundMoney(value) * 100)
  const number = Math.floor(totalPaise / 100)
  const paise = totalPaise % 100

  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

  function belowHundred(amount) {
    if (amount < 20) return ones[amount]
    return `${tens[Math.floor(amount / 10)]}${amount % 10 ? ` ${ones[amount % 10]}` : ''}`
  }

  function belowThousand(amount) {
    if (amount < 100) return belowHundred(amount)
    return `${ones[Math.floor(amount / 100)]} Hundred${amount % 100 ? ` ${belowHundred(amount % 100)}` : ''}`
  }

  function wholeNumber(amount) {
    if (amount < 1000) return belowThousand(amount)
    const [size, name] = amount >= 10000000 ? [10000000, 'Crore'] : amount >= 100000 ? [100000, 'Lakh'] : [1000, 'Thousand']
    return `${wholeNumber(Math.floor(amount / size))} ${name} ${wholeNumber(amount % size)}`.trim()
  }

  return `Rupees ${wholeNumber(number) || 'Zero'}${paise ? ` and ${belowHundred(paise)} Paise` : ''} only.`
}

function BillingSystem() {
  const [products, setProducts] = useState(() => {
    const saved = localStorage.getItem('ske-products')
    if (!saved) return initialProducts
    try { return JSON.parse(saved) } catch { return initialProducts }
  })
  const [customers, setCustomers] = useState(() => {
    const saved = localStorage.getItem('ske-customers')
    if (!saved) return initialCustomers
    try { return JSON.parse(saved) } catch { return initialCustomers }
  })
  const [invoices, setInvoices] = useState(() => {
    const saved = localStorage.getItem('ske-invoices')
    if (!saved) return []
    try { return JSON.parse(saved) } catch { return [] }
  })
  const [companyDetails] = useState(loadCompanyDetails)
  const [customerId, setCustomerId] = useState('')
  const [invoiceState, setInvoiceState] = useState('Tamil Nadu')
  const [taxType, setTaxType] = useState('GST')
  const [items, setItems] = useState([
    { id: 1, productId: '', hsn: '', quantity: 1, rate: 0, discount: 0, gst: 18 },
  ])
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('UPI')
  const [paymentReference, setPaymentReference] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [previewInvoice, setPreviewInvoice] = useState(null)

  useEffect(() => {
    localStorage.setItem('ske-invoices', JSON.stringify(invoices))
  }, [invoices])

  useEffect(() => {
    if (!isFirebaseConfigured || !db) return

    async function loadBillingData() {
      try {
        const [productSnapshot, customerSnapshot, invoiceSnapshot] = await Promise.all([
          getDocs(collection(db, 'products')),
          getDocs(collection(db, 'customers')),
          getDocs(query(collection(db, 'invoices'), orderBy('createdAt', 'desc'), limit(20))),
        ])
        if (!productSnapshot.empty) {
          setProducts(productSnapshot.docs.map((document) => ({ id: document.id, ...document.data(), stock: Number(document.data().stock || 0) })))
        }
        if (!customerSnapshot.empty) {
          setCustomers(customerSnapshot.docs.map((document) => ({ id: document.id, ...document.data() })))
        }
        if (!invoiceSnapshot.empty) {
          setInvoices(invoiceSnapshot.docs.map((document) => ({ id: document.id, ...document.data() })))
        }
      } catch {
        setError('Firestore unavailable. Invoices will be saved locally.')
      }
    }

    loadBillingData()
  }, [])

  function addItem() {
    setItems((current) => [
      ...current,
      { id: Date.now(), productId: '', hsn: '', quantity: 1, rate: 0, discount: 0, gst: taxType === 'GST' ? 18 : 0 },
    ])
  }

  function updateItem(id, field, value) {
    setItems((current) => current.map((item) => {
      if (item.id !== id) return item
      if (field === 'productId') {
        const product = products.find((entry) => entry.id === value)
        if (!product) return { ...item, productId: '' }
        return {
          ...item,
          productId: value,
          hsn: product.hsn || '',
          rate: Number(product.salePrice || 0),
          gst: taxType === 'GST' ? Number(product.gst ?? 18) : 0,
        }
      }
      return {
        ...item,
        [field]: ['quantity', 'rate', 'discount', 'gst', 'hsn'].includes(field) ? value : value,
      }
    }))
  }

  const grossSubtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.rate || 0), 0)
  const discountTotal = items.reduce((sum, item) => sum + Number(item.discount || 0), 0)
  const subtotal = Math.max(0, grossSubtotal - discountTotal)
  const isInterState = taxType === 'GST' && invoiceState.trim().toLowerCase() !== 'tamil nadu'
  const taxDetails = items.reduce((totals, item) => {
    const lineSubtotal = Number(item.quantity || 0) * Number(item.rate || 0)
    const taxable = Math.max(0, lineSubtotal - Number(item.discount || 0))
    const gst = taxType === 'GST' ? Number(item.gst || 0) : 0
    if (isInterState) {
      totals.igst += taxable * gst / 100
    } else {
      totals.cgst += taxable * (gst / 2) / 100
      totals.sgst += taxable * (gst / 2) / 100
    }
    return totals
  }, { cgst: 0, sgst: 0, igst: 0 })
  const totalTax = taxDetails.cgst + taxDetails.sgst + taxDetails.igst
  const grandTotal = subtotal + totalTax

  useEffect(() => {
    const upiId = import.meta.env.VITE_UPI_ID || companyDetails.upiId
    if (!upiId) return
    const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('Shree Krishna Enterprise')}&am=${grandTotal.toFixed(2)}&cu=INR`
    QRCode.toDataURL(upiUri, { width: 160, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''))
  }, [companyDetails.upiId, grandTotal])

  async function saveInvoice(event) {
    event.preventDefault()
    setError('')
    setSaved('')
    const selectedCustomer = customers.find((customer) => customer.id === customerId)
    const validItems = items.filter((item) => item.productId && Number(item.quantity) > 0 && Number(item.rate) >= 0)
    if (!selectedCustomer) {
      setError('Please select a customer.')
      return
    }
    if (validItems.length === 0) {
      setError('Add at least one valid product.')
      return
    }

    const now = new Date()
    const invoiceNumber = `SKE-${now.getFullYear()}-${now.toISOString().slice(5, 7)}${now.toISOString().slice(8, 10)}-${now.getTime().toString().slice(-5)}`
    const invoice = {
      number: invoiceNumber,
      date: now.toLocaleDateString('en-IN'),
      time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      customer: { id: selectedCustomer.id, name: selectedCustomer.name, phone: selectedCustomer.phone, gst: selectedCustomer.gst, address: selectedCustomer.address, state: selectedCustomer.state },
      placeOfSupply: invoiceState,
      taxType,
      items: validItems.map((item) => {
        const product = products.find((entry) => entry.id === item.productId)
        return {
          productId: item.productId,
          name: product?.name || '',
          hsn: String(item.hsn || ''),
          quantity: Number(item.quantity),
          rate: Number(item.rate),
          discount: Number(item.discount || 0),
          gst: taxType === 'GST' ? Number(item.gst || 0) : 0,
        }
      }),
      grossSubtotal,
      subtotal,
      discount: discountTotal,
      cgst: taxDetails.cgst,
      sgst: taxDetails.sgst,
      igst: taxDetails.igst,
      totalTax,
      grandTotal,
      status: 'Paid',
      paymentMethod,
      paymentReference: paymentReference.trim(),
      whatsappStatus: 'Not sent',
      emailStatus: 'Not sent',
      createdAt: new Date().toISOString(),
    }

    setInvoices((current) => [invoice, ...current])
    if (isFirebaseConfigured && db) {
      try { await addDoc(collection(db, 'invoices'), { ...invoice, createdAt: invoice.createdAt }) } catch { setError('Invoice saved locally. Could not save to Firestore.') }
    }
    setSaved(`${invoiceNumber} created successfully`)
  }

  async function updateInvoiceStatus(invoice, status) {
    setInvoices((current) => current.map((item) =>
      (item.id || item.number) === (invoice.id || invoice.number) ? { ...item, status } : item,
    ))
    if (isFirebaseConfigured && db && invoice.id && !invoice.id.startsWith('local-')) {
      try { await updateDoc(doc(db, 'invoices', invoice.id), { status }) } catch { setError('Status saved locally. Could not update Firestore.') }
    }
  }

  function printInvoice(invoice) {
    setPreviewInvoice(invoice)
    window.setTimeout(() => window.print(), 100)
  }

  function sendInvoiceWhatsApp(invoice) {
    if (isOfflineDesktopBuild) {
      setError('WhatsApp delivery requires an internet connection and is unavailable in offline mode.')
      return
    }
    const phone = String(invoice.customer?.phone || '').replace(/\D/g, '')
    if (!phone) {
      setError('Customer phone number is required for WhatsApp delivery.')
      return
    }
    const message = [
      'Shree Krishna Enterprise',
      `Invoice: ${invoice.number}`,
      `Date: ${invoice.date}`,
      `Customer: ${invoice.customer?.name || ''}`,
      `Amount: ${formatCurrency(invoice.grandTotal)}`,
      'Thank you for your business.',
    ].join('\n')
    const whatsappPhone = phone.length === 10 ? `91${phone}` : phone
    window.open(`https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
    const opened = { ...invoice, whatsappStatus: 'Opened' }
    setPreviewInvoice((current) => current?.number === invoice.number ? opened : current)
    setInvoices((current) => current.map((item) =>
      (item.id || item.number) === (invoice.id || invoice.number) ? opened : item,
    ))
  }

  async function sendInvoiceEmail(invoice) {
    if (isOfflineDesktopBuild) {
      setError('Email delivery requires an internet connection and is unavailable in offline mode.')
      return
    }
    const endpoint = import.meta.env.VITE_INVOICE_EMAIL_API_URL
    if (!endpoint) {
      setError('Email API is not configured. Set VITE_INVOICE_EMAIL_API_URL.')
      return
    }
    if (!invoice.customer?.email) {
      setError('Customer email address is required.')
      return
    }

    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: invoice.customer.email,
          subject: `Invoice ${invoice.number} - Shree Krishna Enterprise`,
          invoice,
        }),
      })
      if (!response.ok) throw new Error(`Email service returned ${response.status}`)

      const delivered = { ...invoice, emailStatus: 'Sent' }
      setPreviewInvoice((current) => current?.number === invoice.number ? delivered : current)
      setInvoices((current) => current.map((item) =>
        (item.id || item.number) === (invoice.id || invoice.number) ? delivered : item,
      ))
      if (isFirebaseConfigured && db && invoice.id && !invoice.id.startsWith('local-')) {
        await updateDoc(doc(db, 'invoices', invoice.id), { emailStatus: 'Sent' })
      }
    } catch (deliveryError) {
      setError(`Could not send email: ${deliveryError.message}`)
    }
  }

  return (
    <>
      <div className="billing-layout">
        <article className="panel invoice-form-panel">
          <div className="panel-heading">
            <div><h2>Create GST Invoice</h2><p>Customer and tax details</p></div>
            <span className="invoice-number">DRAFT</span>
          </div>
          <form onSubmit={saveInvoice} className="invoice-form">
            <div className="invoice-meta-grid">
              <label>Customer<select value={customerId} onChange={(event) => {
                setCustomerId(event.target.value)
                const customer = customers.find((entry) => entry.id === event.target.value)
                if (customer?.state) setInvoiceState(customer.state)
              }}><option value="">Select customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
              <label>Place of Supply<input value={invoiceState} onChange={(event) => setInvoiceState(event.target.value)} /></label>
              <label>Invoice Type<select value={taxType} onChange={(event) => {
                const nextType = event.target.value
                setTaxType(nextType)
                setItems((current) => current.map((item) => ({ ...item, gst: nextType === 'GST' ? (item.gst || 18) : 0 })))
              }}><option>GST</option><option>Non-GST</option></select></label>
            </div>
            <div className="payment-fields">
              <label>Payment Method<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}><option>UPI</option><option>Cash</option><option>Bank Transfer</option><option>Cheque</option><option>Credit</option></select></label>
              {paymentMethod !== 'Cash' && <label>Payment Reference<input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="UPI / transaction ID" /></label>}
            </div>

            <div className="invoice-items-heading"><strong>Items</strong><button type="button" onClick={addItem}><Icon name="plus" size={15} />Add item</button></div>
            <div className="invoice-items">
              {items.map((item, index) => (
                <div className="invoice-item" key={item.id}>
                  <label><span>Product</span><select value={item.productId} onChange={(event) => updateItem(item.id, 'productId', event.target.value)}><option value="">Select product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
                  <label><span>HSN</span><input value={item.hsn} onChange={(event) => updateItem(item.id, 'hsn', event.target.value)} placeholder="HSN" /></label>
                  <label><span>Qty</span><input type="number" min="1" value={item.quantity} onChange={(event) => updateItem(item.id, 'quantity', event.target.value)} /></label>
                  <label><span>Rate</span><input type="number" min="0" step="0.01" value={item.rate} onChange={(event) => updateItem(item.id, 'rate', event.target.value)} /></label>
                  <label><span>Discount</span><input type="number" min="0" step="0.01" value={item.discount} onChange={(event) => updateItem(item.id, 'discount', event.target.value)} /></label>
                  {taxType === 'GST' && <label><span>GST</span><select value={item.gst} onChange={(event) => updateItem(item.id, 'gst', event.target.value)}><option value="0">0%</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label>}
                  <button type="button" className="remove-item" disabled={items.length === 1} onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))} aria-label={`Remove item ${index + 1}`}>×</button>
                </div>
              ))}
            </div>

            {error && <p className="form-error" role="alert">{error}</p>}
            {saved && <p className="invoice-success" role="status">{saved}</p>}
            <div className="invoice-submit-row"><button type="submit" className="primary-button">Save Invoice</button></div>
          </form>
        </article>

        <aside className="panel invoice-summary">
          <div className="summary-heading"><h2>Invoice Summary</h2></div>
          <div className="summary-lines">
            <div><span>Taxable Amount</span><strong>{formatCurrency(subtotal)}</strong></div>
            {discountTotal > 0 && <div><span>Discount</span><strong>- {formatCurrency(discountTotal)}</strong></div>}
            {taxType === 'GST' && isInterState ? (
              <div><span>IGST</span><strong>{formatCurrency(taxDetails.igst)}</strong></div>
            ) : taxType === 'GST' ? (
              <>
                <div><span>CGST</span><strong>{formatCurrency(taxDetails.cgst)}</strong></div>
                <div><span>SGST</span><strong>{formatCurrency(taxDetails.sgst)}</strong></div>
              </>
            ) : <div><span>Tax</span><strong>₹0</strong></div>}
            <div className="summary-total"><span>Grand Total</span><strong>{formatCurrency(grandTotal)}</strong></div>
          </div>
          <div className="upi-payment">
            {qrDataUrl ? <img src={qrDataUrl} alt="UPI payment QR code" /> : <div className="qr-placeholder">QR</div>}
            <div><strong>Pay via UPI</strong><span>{import.meta.env.VITE_UPI_ID || companyDetails.upiId || 'Set UPI ID in Company Settings'}</span></div>
          </div>
        </aside>
      </div>

      <article className="panel recent-invoices">
        <div className="panel-heading"><div><h2>Recent Invoices</h2><p>Saved billing records</p></div></div>
        <div className="table-wrap">
          <table className="inventory-table">
            <thead><tr><th>INVOICE</th><th>CUSTOMER</th><th>DATE</th><th>TYPE</th><th>TOTAL</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
            <tbody>
              {invoices.slice(0, 10).map((invoice) => (
                <tr key={invoice.id || invoice.number}>
                  <td><strong>{invoice.number}</strong></td><td>{invoice.customer?.name || '-'}</td><td>{invoice.date || '-'}</td><td>{invoice.taxType || 'GST'}</td><td>{formatCurrency(invoice.grandTotal)}</td>
                  <td><button type="button" className={invoice.status === 'Paid' ? 'status paid status-button' : 'status pending status-button'} onClick={() => updateInvoiceStatus(invoice, invoice.status === 'Paid' ? 'Pending' : 'Paid')}>{invoice.status || 'Pending'}</button></td>
                  <td><div className="row-actions"><button type="button" onClick={() => printInvoice(invoice)}>Print</button><button type="button" onClick={() => setPreviewInvoice(invoice)}>Preview</button><button type="button" onClick={() => sendInvoiceWhatsApp(invoice)}>WhatsApp</button><button type="button" onClick={() => sendInvoiceEmail(invoice)}>Email</button></div></td>
                </tr>
              ))}
              {invoices.length === 0 && <tr><td colSpan="7" className="empty-state">No invoices created yet</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      {previewInvoice && (
        <div className="modal-backdrop invoice-preview-backdrop" role="presentation">
          <section className="a4-invoice" role="dialog" aria-modal="true" aria-label="A4 invoice preview">
            <div className="invoice-preview-toolbar no-print">
              <button type="button" onClick={() => setPreviewInvoice(null)}>Close</button>
              <button type="button" onClick={() => sendInvoiceWhatsApp(previewInvoice)}>WhatsApp</button>
              <button type="button" onClick={() => sendInvoiceEmail(previewInvoice)}>Email</button>
              <button type="button" className="primary-button" onClick={() => window.print()}>Print / Save PDF</button>
            </div>
            {error && <p className="delivery-error no-print" role="alert">{error}</p>}
            <div className="a4-invoice-body">
              <header className="invoice-letterhead">
                <div className="invoice-logo-crest"><CompanyLogo /></div>
                <div className="invoice-company-details">
                  <h1>SHREE KRISHNA ENTERPRISE</h1>
                  {companyDetails.address && <p>{companyDetails.address}</p>}
                  {(companyDetails.phone || companyDetails.email) && <p>Phone / WhatsApp: {companyDetails.phone || '-'} | Email: {companyDetails.email || '-'}</p>}
                  {companyDetails.gstin && <p><strong>Seller GSTIN: {companyDetails.gstin}</strong></p>}
                  <h2>TAX INVOICE</h2>
                </div>
              </header>
              <section className="invoice-meta-row">
                <div className="invoice-bill-to">
                  <h3>Buyer / Bill To</h3>
                  <strong>{previewInvoice.customer?.name}</strong>
                  <p>{previewInvoice.customer?.address}</p>
                  <p>{previewInvoice.customer?.state}</p>
                  <p>Mobile: {previewInvoice.customer?.phone}</p>
                  <p>Email: {previewInvoice.customer?.email || '-'}</p>
                  <p>Buyer GSTIN: {previewInvoice.customer?.gst || '-'}</p>
                  <p>Supply Type: {previewInvoice.igst ? 'Inter State - IGST' : 'Within State - CGST + SGST'}</p>
                </div>
                <div className="invoice-reference">
                  <p><strong>Invoice No:</strong> {previewInvoice.number}</p>
                  <p><strong>Date:</strong> {previewInvoice.date}</p>
                  <p><strong>Time:</strong> {previewInvoice.time || '-'}</p>
                </div>
              </section>
              <table className="a4-items">
                <thead><tr><th>Item No</th><th>Item description</th><th>HSN Code</th><th>Qty</th><th>Rate</th><th>Discount</th><th>GST Rate</th><th>Amount</th></tr></thead>
                <tbody>{previewInvoice.items?.map((item, index) => {
                  const gross = item.quantity * item.rate
                  const amount = Math.max(0, gross - Number(item.discount || 0))
                  return <tr key={`${item.productId}-${index}`}><td>{index + 1}</td><td>{item.name}</td><td>{item.hsn || '-'}</td><td>{item.quantity}</td><td>{formatCurrency(item.rate)}</td><td>{formatCurrency(item.discount || 0)}</td><td>{item.gst}%</td><td>{formatCurrency(amount)}</td></tr>
                })}</tbody>
              </table>
              <section className="a4-totals">
                <div className="payment-note">
                  <strong>Amount in words:</strong>
                  <p>{amountInWords(previewInvoice.grandTotal)}</p>
                  <strong>Seller Bank / Payment Details</strong>
                  <p>{previewInvoice.paymentMethod || 'UPI'} ID: {import.meta.env.VITE_UPI_ID || companyDetails.upiId || 'Set UPI ID in Company Settings'}</p>
                  <p>Payment Status: {previewInvoice.status || 'Pending'}</p>
                  <p>Thank you for your business.</p>
                </div>
                <div>
                  <div><span>Subtotal:</span><strong>{formatCurrency(previewInvoice.grossSubtotal || previewInvoice.subtotal)}</strong></div>
                  <div><span>Discount:</span><strong>{formatCurrency(previewInvoice.discount || 0)}</strong></div>
                  {previewInvoice.igst ? <div><span>IGST:</span><strong>{formatCurrency(previewInvoice.igst)}</strong></div> : <><div><span>CGST:</span><strong>{formatCurrency(previewInvoice.cgst)}</strong></div><div><span>SGST:</span><strong>{formatCurrency(previewInvoice.sgst)}</strong></div></>}
                  <div className="grand"><span>Grand Total</span><strong>{formatCurrency(previewInvoice.grandTotal)}</strong></div>
                </div>
              </section>
              {qrDataUrl && <div className="invoice-qr"><img src={qrDataUrl} alt="Scan to pay" /><span>Scan to pay</span></div>}
              <footer className="invoice-footer">
                <p>Goods once sold cannot be taken back</p>
              </footer>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

const companyDefaults = {
  name: 'SHREE KRISHNA ENTERPRISE',
  phone: '',
  email: '',
  upiId: '',
  gstin: '',
  address: '',
  bankName: '',
  accountHolder: '',
  accountNumber: '',
  ifsc: '',
  invoiceFooter: 'Goods once sold cannot be taken back',
}

function loadCompanyDetails() {
  try {
    return { ...companyDefaults, ...JSON.parse(localStorage.getItem('ske-company-settings') || '{}') }
  } catch {
    return companyDefaults
  }
}

const invoiceCountersKey = 'ske-invoice-counters'

// April to March, for example '26-27'.
function getFinancialYear(date) {
  const startYear = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`
}

function loadInvoiceCounters() {
  const counters = JSON.parse(localStorage.getItem(invoiceCountersKey) || '{}')
  return counters && typeof counters === 'object' && !Array.isArray(counters) ? counters : {}
}

// Consecutive numbers per financial year, such as SKE-26-27-0001 (GST allows at
// most 16 characters). The last number is stored, so a removed bill's number is never reused.
function issueInvoiceNumber(isGstBill, date, invoices) {
  const series = `${isGstBill ? 'SKE' : 'BOS'}-${getFinancialYear(date)}`
  const counters = loadInvoiceCounters()
  const highestSaved = invoices.reduce((highest, invoice) => {
    const number = String(invoice.number || '')
    const sequence = number.startsWith(`${series}-`) ? Number(number.slice(series.length + 1)) : 0
    return Number.isInteger(sequence) ? Math.max(highest, sequence) : highest
  }, 0)
  const next = Math.max(Number(counters[series]) || 0, highestSaved) + 1
  localStorage.setItem(invoiceCountersKey, JSON.stringify({ ...counters, [series]: next }))
  return `${series}-${String(next).padStart(4, '0')}`
}

function roundMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100
}

function getInvoicePaid(invoice) {
  if (Array.isArray(invoice.payments)) {
    return roundMoney(invoice.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0))
  }
  return invoice.status === 'Paid' ? roundMoney(invoice.grandTotal) : 0
}

function getInvoiceBalance(invoice) {
  return Math.max(0, roundMoney(roundMoney(invoice.grandTotal) - getInvoicePaid(invoice)))
}

function withInvoicePayments(invoice, payments) {
  const updated = { ...invoice, payments }
  const status = getInvoiceBalance(updated) === 0 ? 'Paid' : getInvoicePaid(updated) > 0 ? 'Partial' : 'Pending'
  return { ...updated, status }
}

function BillDocument({ invoice, companyDetails, qrDataUrl }) {
  const isGstBill = invoice.taxType === 'GST'
  const placeCode = findStateCode(invoice.placeOfSupply)
  return (
    <div className="simple-bill-preview">
      <div className="simple-bill-topline">
        <span>{[invoice.date, invoice.time].filter(Boolean).join(', ')}</span>
        <span>{companyDetails.name} | Billing &amp; Inventory</span>
      </div>
      <header className="simple-bill-header">
        <img src={companyLogo} alt={companyDetails.name} />
        <h2>{companyDetails.name}</h2>
        <p>{companyDetails.address}</p>
        <p>Phone / WhatsApp: {companyDetails.phone} | Email: {companyDetails.email}</p>
        <p><strong>Seller GSTIN: {companyDetails.gstin}</strong></p>
        <h3>{isGstBill ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</h3>
      </header>
      <section className="simple-bill-meta">
        <div>
          <h3>Buyer / Bill To</h3>
          <strong>{invoice.customer?.name}</strong>
          <p>{invoice.customer?.address}</p>
          <p>Mobile: {invoice.customer?.mobile || invoice.customer?.phone || '-'}</p>
          <p>Email: {invoice.customer?.email || '-'}</p>
          <p>Buyer GSTIN: {invoice.customer?.gst || invoice.customer?.gstin || '-'}</p>
          {placeCode && <p>Place of Supply: {stateByCode[placeCode]} ({placeCode})</p>}
          {isGstBill && <p>Supply Type: {invoice.supplyType === 'inter' || invoice.igst ? 'Inter State - IGST' : 'Within State - CGST + SGST'}</p>}
        </div>
        <div className="simple-bill-reference">
          <p><strong>Invoice No:</strong> {invoice.number}</p>
          <p><strong>Date:</strong> {invoice.date}</p>
          <p><strong>Time:</strong> {invoice.time || '-'}</p>
        </div>
      </section>
      <table className="simple-bill-items">
        <thead><tr><th>Item No</th><th>Item description</th><th>HSN Code</th><th>Qty</th><th>Rate</th><th>Discount</th>{isGstBill && <th>GST Rate</th>}<th>Amount</th></tr></thead>
        <tbody>{invoice.items?.map((item, index) => {
          const taxable = Math.max(0, item.quantity * item.rate - Number(item.discount || 0))
          const tax = invoice.taxType === 'GST' ? taxable * Number(item.gst || 0) / 100 : 0
          return (
            <tr key={`${item.productId}-${index}`}>
              <td>{index + 1}</td><td>{item.name}</td><td>{item.hsn || '-'}</td><td>{item.quantity}</td>
              <td>{formatBillCurrency(item.rate)}</td><td>{formatBillCurrency(item.discount || 0)}</td>{isGstBill && <td>{item.gst || 0}%</td>}
              <td>{formatBillCurrency(taxable + tax)}</td>
            </tr>
          )
        })}</tbody>
      </table>
      <section className="simple-bill-summary">
        <div className="simple-bill-payment-notes">
          <p><strong>Amount in words:</strong> {amountInWords(invoice.grandTotal)}</p>
          <strong>Seller Bank / Payment Details</strong>
          {companyDetails.bankName && <p>Bank: {companyDetails.bankName}</p>}
          {companyDetails.accountHolder && <p>Account holder: {companyDetails.accountHolder}</p>}
          {companyDetails.accountNumber && <p>Account number: {companyDetails.accountNumber}</p>}
          {companyDetails.ifsc && <p>IFSC: {companyDetails.ifsc}</p>}
          <p>UPI ID: {import.meta.env.VITE_UPI_ID || companyDetails.upiId}</p>
          <p>Payment Status: {invoice.status || 'Pending'}</p>
          {invoice.status === 'Partial' && <p>Paid: {formatBillCurrency(getInvoicePaid(invoice))} | Balance: {formatBillCurrency(getInvoiceBalance(invoice))}</p>}
          <p>Thank you for your business.</p>
        </div>
        <div className="simple-bill-totals">
          <div><span>Subtotal:</span><strong>{formatBillCurrency(invoice.grossSubtotal ?? invoice.subtotal)}</strong></div>
          <div><span>Discount:</span><strong>{formatBillCurrency(invoice.discount || 0)}</strong></div>
          {isGstBill && <div><span>Taxable Value:</span><strong>{formatBillCurrency(invoice.subtotal)}</strong></div>}
          {invoice.taxType === 'GST' && invoice.supplyType === 'inter'
            ? <div><span>IGST:</span><strong>{formatBillCurrency(invoice.igst)}</strong></div>
            : invoice.taxType === 'GST'
              ? <><div><span>CGST:</span><strong>{formatBillCurrency(invoice.cgst)}</strong></div><div><span>SGST:</span><strong>{formatBillCurrency(invoice.sgst)}</strong></div></>
              : null}
          <div className="simple-bill-grand"><span>Grand Total:</span><strong>{formatBillCurrency(invoice.grandTotal)}</strong></div>
        </div>
      </section>
      {qrDataUrl && getInvoiceBalance(invoice) > 0 && <div className="simple-bill-qr"><img src={qrDataUrl} alt="Payment QR" /><span>Scan to pay</span></div>}
      <div className="simple-bill-signature"><span>For {companyDetails.name}</span><strong>Authorised Signatory</strong></div>
      <footer className="simple-bill-footer">{companyDetails.invoiceFooter}</footer>
    </div>
  )
}

function CompanySettings() {
  const [settings, setSettings] = useState(() => {
    const saved = localStorage.getItem('ske-company-settings')
    if (!saved) return companyDefaults
    try { return { ...companyDefaults, ...JSON.parse(saved) } } catch { return companyDefaults }
  })
  const [message, setMessage] = useState('')
  const [backupFolder, setBackupFolder] = useState('')
  useEffect(() => {
    localStorage.setItem('ske-company-settings', JSON.stringify(settings))
  }, [settings])

  useEffect(() => {
    if (!window.offlineFiles) return
    window.offlineFiles.getBackupFolder()
      .then(setBackupFolder)
      .catch(() => setMessage('Could not access the Desktop\\SK12345 backup folder.'))
  }, [])

  function saveSettings(event) {
    event.preventDefault()
    setMessage('Company settings saved successfully.')
  }

  function updateField(field, value) {
    setSettings((current) => ({ ...current, [field]: value }))
  }

  function getBackupData() {
    const backup = {}
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key?.startsWith('ske-') && key !== 'ske-authenticated') backup[key] = localStorage.getItem(key)
    }
    return backup
  }

  async function downloadBackup() {
    const backup = getBackupData()
    if (window.offlineFiles) {
      try {
        const { fileName } = await window.offlineFiles.saveBackup(backup)
        setMessage(`Backup saved in Desktop\\SK12345: ${fileName}`)
      } catch (backupError) {
        setMessage(backupError.message || 'Could not save the backup to Desktop\\SK12345.')
      }
      return
    }

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `shree-krishna-backup-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  function applyBackup(backup) {
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
      setMessage('Invalid backup file.')
      return
    }

    const entries = Object.entries(backup).filter(([key, value]) =>
      key.startsWith('ske-') && key !== 'ske-authenticated' && typeof value === 'string',
    )
    if (!entries.length) {
      setMessage('The backup file contains no valid application data.')
      return
    }
    if (!window.confirm('Restore this backup? Matching application data will be replaced.')) return

    try {
      // Never move invoice numbers backwards when an older backup is restored.
      const currentCounters = loadInvoiceCounters()
      entries.forEach(([key, value]) => localStorage.setItem(key, value))
      const restoredCounters = loadInvoiceCounters()
      Object.entries(currentCounters).forEach(([series, number]) => {
        restoredCounters[series] = Math.max(Number(restoredCounters[series]) || 0, Number(number) || 0)
      })
      localStorage.setItem(invoiceCountersKey, JSON.stringify(restoredCounters))
      setMessage('Backup restored. Reloading application data...')
      window.setTimeout(() => window.location.reload(), 700)
    } catch {
      setMessage('Could not restore the backup. Check available local storage and try again.')
    }
  }

  function restoreBackup(event) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        applyBackup(JSON.parse(String(reader.result)))
      } catch {
        setMessage('Invalid backup file.')
      }
    }
    reader.onerror = () => setMessage('Could not read the selected backup file.')
    reader.readAsText(file)
  }

  async function importDesktopBackup() {
    try {
      const result = await window.offlineFiles.importBackup()
      if (!result.canceled) applyBackup(result.backup)
    } catch (backupError) {
      setMessage(backupError.message || 'Could not import that backup file.')
    }
  }

  return (
    <>
      <article className="panel settings-panel">
        <div className="settings-heading">
          <div><h2>Company Settings</h2><p>நிறுவன அமைப்புகள்</p></div>
          {message && <span className="settings-message">{message}</span>}
        </div>
        <form onSubmit={saveSettings} className="settings-form">
          <div className="settings-grid">
            <label>Company name<input value={settings.name} onChange={(event) => updateField('name', event.target.value)} /></label>
            <label>Phone / WhatsApp<input value={settings.phone} onChange={(event) => updateField('phone', event.target.value)} /></label>
            <label>Email<input type="email" value={settings.email} onChange={(event) => updateField('email', event.target.value)} /></label>
            <label>UPI ID (for QR)<input value={settings.upiId} onChange={(event) => updateField('upiId', event.target.value)} /></label>
            <label>Seller GSTIN<input value={settings.gstin} onChange={(event) => updateField('gstin', event.target.value)} /></label>
            <label>Address<textarea value={settings.address} onChange={(event) => updateField('address', event.target.value)} /></label>
            <label>Bank name<input value={settings.bankName} onChange={(event) => updateField('bankName', event.target.value)} /></label>
            <label>Account holder name<input value={settings.accountHolder} onChange={(event) => updateField('accountHolder', event.target.value)} /></label>
            <label>Account number<input value={settings.accountNumber} onChange={(event) => updateField('accountNumber', event.target.value)} /></label>
            <label>IFSC<input value={settings.ifsc} onChange={(event) => updateField('ifsc', event.target.value)} /></label>
            <label>Invoice footer / return policy<input value={settings.invoiceFooter} onChange={(event) => updateField('invoiceFooter', event.target.value)} /></label>
          </div>
          <button type="submit" className="primary-button">Save Settings</button>
        </form>
      </article>

      <article className="panel backup-panel">
        <div className="settings-heading"><div><h2>Data backup</h2><p>Export or restore local application data</p></div></div>
        {backupFolder && <p className="backup-location">Backup folder: {backupFolder}</p>}
        <div className="backup-actions">
          <button type="button" className="primary-button" onClick={downloadBackup}>
            {window.offlineFiles ? 'Save Backup to Desktop Folder' : 'Download Backup JSON'}
          </button>
          {window.offlineFiles
            ? <button type="button" className="secondary-button" onClick={importDesktopBackup}>Import Backup JSON</button>
            : <label className="secondary-button">Restore Backup<input type="file" accept=".json,application/json" onChange={restoreBackup} /></label>}
        </div>
      </article>
    </>
  )
}

const enterpriseFeatureConfig = {
  Suppliers: {
    key: 'ske-suppliers',
    addLabel: 'Add Supplier',
    fields: ['name', 'phone', 'gstin', 'address'],
    initial: [
      { id: 'supplier-1', name: 'Thanjai Hardware', phone: '9444455555', gstin: '33AAACT1234A1Z1', address: 'Thanjavur' },
    ],
  },
  Purchases: {
    key: 'ske-purchases',
    addLabel: 'New Purchase',
    fields: ['supplier', 'invoice', 'date', 'amount'],
    initial: [
      { id: 'purchase-1', supplier: 'Thanjai Hardware', invoice: 'PUR-1001', date: '2026-12-19', amount: '₹25,000' },
    ],
  },
  'GST & Stock Reports': {
    key: 'ske-stock-reports',
    addLabel: 'Generate Report',
    fields: ['report', 'period', 'status'],
    initial: [
      { id: 'report-1', report: 'GST Summary', period: 'December 2026', status: 'Ready' },
      { id: 'report-2', report: 'Low Stock', period: 'Current stock', status: '16 items' },
    ],
  },
  'Users & Roles': {
    key: 'ske-users',
    addLabel: 'Add User',
    fields: ['name', 'username', 'role', 'status'],
    initial: [
      { id: 'user-1', name: 'Admin Kumar', username: 'admin', role: 'Administrator', status: 'Active' },
    ],
  },
}

function PurchaseManagement() {
  const [suppliers] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ske-suppliers') || '[]') } catch { return [] }
  })
  const [products, setProducts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ske-products') || '[]') } catch { return [] }
  })
  const [purchases, setPurchases] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ske-purchases-full') || '[]') } catch { return [] }
  })
  const [supplierId, setSupplierId] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(getLocalDateInputValue)
  const [gstEnabled, setGstEnabled] = useState(true)
  const [paymentMode, setPaymentMode] = useState('Cash')
  const [paidAmount, setPaidAmount] = useState(0)
  const [billFile, setBillFile] = useState('')
  const [billFileName, setBillFileName] = useState('')
  const [error, setError] = useState('')
  const [items, setItems] = useState([
    { id: 1, name: '', hsn: '', quantity: 1, packing: 'Bags', weight: '', weightUnit: 'kg', rate: 0, gst: 0, sku: '', sellingPrice: 0 },
  ])

  useEffect(() => {
    localStorage.setItem('ske-purchases-full', JSON.stringify(purchases))
  }, [purchases])

  useEffect(() => {
    localStorage.setItem('ske-products', JSON.stringify(products))
  }, [products])

  const supplier = suppliers.find((entry) => entry.id === supplierId)
  const interState = supplier?.stateCode && supplier.stateCode !== '33'
  const subtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.rate || 0), 0)
  const totalWeight = items.reduce((sum, item) => {
    const multiplier = item.weightUnit === 'g' ? 0.001 : item.weightUnit === 'mg' ? 0.000001 : item.weightUnit === 'quintal' ? 100 : item.weightUnit === 'tonne' ? 1000 : item.weightUnit === 'kg' ? 1 : 0
    return sum + Number(item.quantity || 0) * Number(item.weight || 0) * multiplier
  }, 0)
  const taxable = subtotal
  const taxDetails = items.reduce((totals, item) => {
    const line = Number(item.quantity || 0) * Number(item.rate || 0)
    const gst = gstEnabled ? Number(item.gst || 0) : 0
    if (interState) totals.igst += line * gst / 100
    else {
      totals.cgst += line * (gst / 2) / 100
      totals.sgst += line * (gst / 2) / 100
    }
    return totals
  }, { cgst: 0, sgst: 0, igst: 0 })
  const totalTax = taxDetails.cgst + taxDetails.sgst + taxDetails.igst
  const grandTotal = taxable + totalTax
  const paid = Math.min(Number(paidAmount || 0), grandTotal)
  const balance = Math.max(0, grandTotal - paid)

  function addItem() {
    setItems((current) => [...current, { id: Date.now(), name: '', hsn: '', quantity: 1, packing: 'Bags', weight: '', weightUnit: 'kg', rate: 0, gst: 0, sku: '', sellingPrice: 0 }])
  }

  function updateItem(id, field, value) {
    setItems((current) => current.map((item) => {
      if (item.id !== id) return item
      if (field === 'name') {
        const existing = products.find((product) => product.name.toLowerCase() === String(value).trim().toLowerCase())
        if (existing) {
          return { ...item, name: value, hsn: existing.hsn || '', gst: existing.gst || 0, sku: existing.sku || '', rate: existing.purchasePrice || 0, sellingPrice: existing.salePrice || 0 }
        }
      }
      return { ...item, [field]: value }
    }))
  }

  function removeItem(id) {
    setItems((current) => current.length === 1 ? current : current.filter((item) => item.id !== id))
  }

  function handleBillFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 400 * 1024) {
      setError('Bill file must be 400 KB or smaller.')
      event.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setBillFile(String(reader.result))
      setBillFileName(file.name)
      setError('')
    }
    reader.readAsDataURL(file)
  }

  function savePurchase(event) {
    event.preventDefault()
    setError('')
    if (!supplierId) {
      setError('Select a supplier.')
      return
    }
    if (!invoiceNumber.trim()) {
      setError('Supplier invoice number is required.')
      return
    }
    const validItems = items.filter((item) => item.name.trim() && Number(item.quantity) > 0)
    if (!validItems.length) {
      setError('Add at least one purchase item.')
      return
    }

    const purchase = {
      id: `purchase-${Date.now()}`,
      number: invoiceNumber.trim(),
      date: purchaseDate,
      supplier: { id: supplier.id, name: supplier.name, gstin: supplier.gstin || '', stateCode: supplier.stateCode || '33', state: supplier.state || '' },
      gstEnabled,
      interState,
      items: validItems.map((item) => ({
        name: item.name.trim(),
        hsn: item.hsn.trim(),
        quantity: Number(item.quantity),
        packing: item.packing,
        weight: Number(item.weight || 0),
        weightUnit: item.weightUnit,
        rate: Number(item.rate || 0),
        gst: gstEnabled ? Number(item.gst || 0) : 0,
        sku: item.sku.trim(),
        sellingPrice: Number(item.sellingPrice || 0),
      })),
      subtotal,
      cgst: taxDetails.cgst,
      sgst: taxDetails.sgst,
      igst: taxDetails.igst,
      tax: totalTax,
      total: grandTotal,
      totalWeight,
      paid,
      balance,
      paymentMode,
      billFile,
      billFileName,
      status: balance === 0 ? 'Paid' : paid > 0 ? 'Partial' : 'Pending',
      createdAt: new Date().toISOString(),
    }

    setPurchases((current) => [purchase, ...current])

    setProducts((current) => {
      const next = [...current]
      validItems.forEach((item, itemIndex) => {
        const quantity = Number(item.quantity || 0)
        const index = next.findIndex((product) => product.name.toLowerCase() === item.name.trim().toLowerCase())
        if (index >= 0) {
          next[index] = { ...next[index], stock: Number(next[index].stock || 0) + quantity, purchasePrice: Number(item.rate || next[index].purchasePrice || 0), hsn: item.hsn || next[index].hsn || '' }
        } else {
          next.push({
            id: `product-${purchase.id.slice('purchase-'.length)}-${itemIndex}`,
            name: item.name.trim(),
            sku: item.sku.trim(),
            hsn: item.hsn.trim(),
            category: 'General',
            purchasePrice: Number(item.rate || 0),
            salePrice: Number(item.sellingPrice || 0),
            stock: quantity,
            gst: gstEnabled ? Number(item.gst || 0) : 0,
          })
        }
      })
      return next
    })

    setItems([{ id: 1, name: '', hsn: '', quantity: 1, packing: 'Bags', weight: '', weightUnit: 'kg', rate: 0, gst: 0, sku: '', sellingPrice: 0 }])
    setInvoiceNumber('')
    setPaidAmount(0)
    setBillFile('')
    setBillFileName('')
  }

  async function deletePurchase(purchase) {
    if (!window.confirm(`Delete purchase ${purchase.number}?`)) return

    const removedQuantities = new Map()
    const purchaseItems = purchase.items || []
    purchaseItems.forEach((item) => {
      const product = products.find((entry) =>
        entry.name.trim().toLowerCase() === String(item.name || '').trim().toLowerCase(),
      )
      if (!product) return
      removedQuantities.set(
        product.id,
        (removedQuantities.get(product.id) || 0) + Number(item.quantity || 0),
      )
    })

    const insufficientStock = [...removedQuantities.entries()]
      .map(([productId, quantity]) => ({
        product: products.find((entry) => entry.id === productId),
        quantity,
      }))
      .find(({ product, quantity }) => Number(product.stock || 0) < quantity)
    if (insufficientStock) {
      setError(`Cannot delete this purchase: ${insufficientStock.product.name} has only ${insufficientStock.product.stock} units in stock, but this purchase added ${insufficientStock.quantity}.`)
      return
    }

    setError('')
    const updatedProducts = products.map((product) => {
      const quantity = removedQuantities.get(product.id) || 0
      return quantity ? { ...product, stock: Number(product.stock || 0) - quantity } : product
    })
    setProducts(updatedProducts)
    setPurchases((current) => current.filter((item) => item.id !== purchase.id))
    try {
      await syncProductStockToFirestore(updatedProducts, removedQuantities)
    } catch {
      setError('Purchase and local inventory were updated, but Firestore stock could not be synchronized.')
    }
  }

  function printPurchase(purchase) {
    const printWindow = window.open('', '_blank', 'width=900,height=700')
    if (!printWindow) return
    printWindow.document.write(`<html><head><title>Purchase ${purchase.number}</title><style>body{font-family:Arial;padding:24px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:7px;text-align:left;font-size:12px}th{background:#eee}.summary{text-align:right;margin-top:16px}</style></head><body><h2>SHREE KRISHNA ENTERPRISE</h2><h3>Purchase Invoice</h3><p><b>Supplier:</b> ${purchase.supplier.name}</p><p><b>Supplier Invoice:</b> ${purchase.number}</p><p><b>Date:</b> ${purchase.date}</p><table><thead><tr><th>Product</th><th>HSN</th><th>Qty / Packing</th><th>Weight</th><th>Rate</th><th>GST</th><th>Amount</th></tr></thead><tbody>${purchase.items.map((item) => `<tr><td>${item.name}</td><td>${item.hsn || '-'}</td><td>${item.quantity} ${item.packing}</td><td>${item.weight} ${item.weightUnit}</td><td>₹${item.rate}</td><td>${item.gst}%</td><td>₹${(item.quantity * item.rate).toFixed(2)}</td></tr>`).join('')}</tbody></table><div class="summary"><p>Total weight: ${purchase.totalWeight.toFixed(3)} kg</p><p>Taxable: ₹${purchase.subtotal.toFixed(2)}</p><p>CGST: ₹${purchase.cgst.toFixed(2)}</p><p>SGST: ₹${purchase.sgst.toFixed(2)}</p><p>IGST: ₹${purchase.igst.toFixed(2)}</p><h3>Invoice Total: ₹${purchase.total.toFixed(2)}</h3></div></body></html>`)
    printWindow.document.close()
    printWindow.focus()
    printWindow.print()
  }

  return (
    <>
      <article className="panel purchase-panel">
        <form onSubmit={savePurchase}>
          <div className="purchase-section">
            <div className="purchase-grid purchase-head-grid">
              <label>Supplier *<select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">Select supplier</option>{suppliers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
              <label>Supplier GSTIN / State<div className="purchase-readonly">{supplier ? `${supplier.gstin || 'Unregistered'}${supplier.state ? ` / ${supplier.state}` : ''}` : '—'}</div></label>
              <label>Supplier invoice number *<input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} placeholder="Supplier invoice number" /></label>
              <label>Purchase date<input type="date" value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} /></label>
            </div>
            <label className="purchase-check"><input type="checkbox" checked={gstEnabled} onChange={(event) => setGstEnabled(event.target.checked)} /> GST applicable/purchase tax</label>
          </div>

          <div className="purchase-section">
            <h2>Items</h2>
            {items.map((item) => (
              <div className="purchase-item-grid" key={item.id}>
                <label>Product name (typeable, existing or new)<input list="purchase-products" value={item.name} onChange={(event) => updateItem(item.id, 'name', event.target.value)} placeholder="Type product name" /><datalist id="purchase-products">{products.map((product) => <option key={product.id || product.name} value={product.name} />)}</datalist></label>
                <label>Qty / number of packs<input type="number" min="1" value={item.quantity} onChange={(event) => updateItem(item.id, 'quantity', event.target.value)} /></label>
                <label>Packing<select value={item.packing} onChange={(event) => updateItem(item.id, 'packing', event.target.value)}>{['Bag', 'Packet', 'Container', 'Box', 'Carton', 'Bottle', 'Can', 'Drum', 'Sack', 'Packet'].map((packing) => <option key={packing}>{packing}</option>)}</select></label>
                <label>Weight / volume per pack<input type="number" min="0" step="0.001" value={item.weight} onChange={(event) => updateItem(item.id, 'weight', event.target.value)} /></label>
                <label>Weight unit<select value={item.weightUnit} onChange={(event) => updateItem(item.id, 'weightUnit', event.target.value)}><option value="g">g</option><option value="kg">kg</option><option value="quintal">quintal</option><option value="tonne">tonne</option><option value="ml">ml</option><option value="L">L</option></select></label>
                <label>Total weight (auto)<div className="purchase-readonly">{Number(item.quantity || 0) * Number(item.weight || 0)} {item.weightUnit}</div></label>
                <label>HSN / SAC<input value={item.hsn} onChange={(event) => updateItem(item.id, 'hsn', event.target.value)} /></label>
                <label>GST %<select value={item.gst} onChange={(event) => updateItem(item.id, 'gst', event.target.value)}><option value="0">0%</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label>
                <label>SKU / Barcode<input value={item.sku} onChange={(event) => updateItem(item.id, 'sku', event.target.value)} /></label>
                <label>Purchase rate / pack<input type="number" min="0" step="0.01" value={item.rate} onChange={(event) => updateItem(item.id, 'rate', event.target.value)} /></label>
                <label>Selling price / unit<input type="number" min="0" step="0.01" value={item.sellingPrice} onChange={(event) => updateItem(item.id, 'sellingPrice', event.target.value)} /></label>
                <button type="button" className="purchase-remove" disabled={items.length === 1} onClick={() => removeItem(item.id)}>Remove</button>
              </div>
            ))}
            <button type="button" className="purchase-add" onClick={addItem}>Add Item</button>

            <div className="purchase-item-table">
              <table>
                <thead><tr><th>Product</th><th>HSN</th><th>Qty / Packing</th><th>Weight per pack</th><th>Total weight</th><th>Rate / pack</th><th>GST</th><th>Amount</th></tr></thead>
                <tbody>{items.map((item) => {
                  const line = Number(item.quantity || 0) * Number(item.rate || 0)
                  const lineTax = gstEnabled ? line * Number(item.gst || 0) / 100 : 0
                  return <tr key={item.id}><td>{item.name || '-'}</td><td>{item.hsn || '-'}</td><td>{item.quantity} {item.packing}</td><td>{item.weight || '-'} {item.weightUnit}</td><td>{Number(item.quantity || 0) * Number(item.weight || 0)} {item.weightUnit}</td><td>{formatCurrency(item.rate)}</td><td>{gstEnabled ? `${item.gst}%` : '-'}</td><td>{formatCurrency(line + lineTax)}</td></tr>
                })}</tbody>
              </table>
              <div className="purchase-summary">
                <div><span>Total weight</span><strong>{totalWeight.toFixed(3)} kg</strong></div>
                <div><span>Taxable value</span><strong>{formatCurrency(taxable)}</strong></div>
                {gstEnabled && (interState
                  ? <div><span>IGST</span><strong>{formatCurrency(taxDetails.igst)}</strong></div>
                  : <><div><span>CGST</span><strong>{formatCurrency(taxDetails.cgst)}</strong></div><div><span>SGST</span><strong>{formatCurrency(taxDetails.sgst)}</strong></div></>)}
                {!gstEnabled && <div><span>GST</span><strong>Not applicable</strong></div>}
                <div className="purchase-grand"><span>Invoice Total</span><strong>{formatCurrency(grandTotal)}</strong></div>
              </div>
            </div>
          </div>

          <div className="purchase-section purchase-payment">
            <div className="purchase-grid">
              <label>Amount paid now ₹<input type="number" min="0" max={grandTotal} step="0.01" value={paidAmount} onChange={(event) => setPaidAmount(event.target.value)} /></label>
              <label>Payment mode<select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value)}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label>
            </div>
            <label>Upload purchase bill / PDF / image (max 400 KB)<input type="file" accept=".pdf,image/*" onChange={handleBillFile} /></label>
            {billFileName && <p className="purchase-file-name">{billFileName}</p>}
            {error && <p className="supplier-error" role="alert">{error}</p>}
            <button type="submit" className="purchase-save">Save Purchase &amp; Update Stock</button>
          </div>
        </form>
      </article>

      <article className="panel purchase-records">
        <div className="supplier-section-title"><h2>Purchase Records</h2></div>
        <div className="tablewrap">
          <table className="purchase-record-table">
            <thead><tr><th>Date</th><th>Invoice</th><th>Supplier / GSTIN</th><th>Packing / Weight</th><th>Total</th><th>GST</th><th>Paid</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {purchases.map((purchase) => (
                <tr key={purchase.id}>
                  <td>{purchase.date}</td>
                  <td>{purchase.number}</td>
                  <td><strong>{purchase.supplier.name}</strong><small>{purchase.supplier.gstin || 'Unregistered'}</small></td>
                  <td>{purchase.items.map((item) => `${item.quantity} ${item.packing}`).join(', ')}<small>{purchase.totalWeight.toFixed(3)} kg</small></td>
                  <td>{formatCurrency(purchase.total)}</td>
                  <td>{formatCurrency(purchase.tax)} {purchase.interState ? 'IGST' : 'CGST+SGST'}</td>
                  <td>{formatCurrency(purchase.paid)}</td>
                  <td><span className={purchase.status === 'Paid' ? 'status paid' : 'status pending'}>{purchase.status}</span></td>
                  <td><div className="supplier-row-actions"><button type="button" onClick={() => printPurchase(purchase)}>Print</button>{purchase.billFile && <button type="button" onClick={() => { const win = window.open(purchase.billFile, '_blank'); if (win) win.opener = null }}>Bill file</button>}<button type="button" className="delete" onClick={() => deletePurchase(purchase)}>Delete</button></div></td>
                </tr>
              ))}
              {purchases.length === 0 && <tr><td colSpan="9" className="supplier-empty">No purchase records</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}

const initialSuppliers = [
  { id: 'supplier-1', name: 'Sephagin Camphors', contact: '', mobile: '', whatsapp: '', email: '', gstin: '', stateCode: '33', state: 'Tamil Nadu', pin: '', openingBalance: 0, terms: 'e.g. 30 days', address: '' },
]

function SupplierManagement() {
  const [suppliers, setSuppliers] = useState(() => {
    const saved = localStorage.getItem('ske-suppliers')
    if (!saved) return initialSuppliers
    try { return JSON.parse(saved) } catch { return [] }
  })
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    name: '', contact: '', mobile: '', whatsapp: '', email: '', gstin: '',
    stateCode: '33', state: 'Tamil Nadu', pin: '', openingBalance: 0,
    terms: 'e.g. 30 days', address: '',
  })

  useEffect(() => {
    localStorage.setItem('ske-suppliers', JSON.stringify(suppliers))
  }, [suppliers])

  function updateField(field, value) {
    setForm((current) => {
      if (field === 'stateCode') {
        return { ...current, stateCode: value, state: stateByCode[value] || '' }
      }
      if (field === 'gstin') {
        const gstin = value.trim().toUpperCase()
        const code = gstin.slice(0, 2)
        return { ...current, gstin, stateCode: code || current.stateCode, state: code ? (stateByCode[code] || current.state) : current.state }
      }
      return { ...current, [field]: value }
    })
  }

  function clearForm() {
    setEditing(null)
    setError('')
    setForm({ name: '', contact: '', mobile: '', whatsapp: '', email: '', gstin: '', stateCode: '33', state: 'Tamil Nadu', pin: '', openingBalance: 0, terms: 'e.g. 30 days', address: '' })
  }

  function saveSupplier(event) {
    event.preventDefault()
    if (!form.name.trim()) {
      setError('Supplier name is required.')
      return
    }
    if (form.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][Z][0-9A-Z]$/i.test(form.gstin.trim())) {
      setError('Enter a valid GSTIN or leave it blank.')
      return
    }

    const saved = {
      ...form,
      name: form.name.trim(),
      gstin: form.gstin.trim().toUpperCase(),
      openingBalance: Number(form.openingBalance || 0),
    }
    if (editing) {
      setSuppliers((current) => current.map((supplier) => supplier.id === editing.id ? { ...supplier, ...saved } : supplier))
    } else {
      setSuppliers((current) => [...current, { id: `supplier-${Date.now()}`, ...saved }])
    }
    clearForm()
  }

  function editSupplier(supplier) {
    setEditing(supplier)
    setError('')
    setForm({
      name: supplier.name || '',
      contact: supplier.contact || '',
      mobile: supplier.mobile || '',
      whatsapp: supplier.whatsapp || '',
      email: supplier.email || '',
      gstin: supplier.gstin || '',
      stateCode: supplier.stateCode || '33',
      state: supplier.state || stateByCode[supplier.stateCode] || 'Tamil Nadu',
      pin: supplier.pin || '',
      openingBalance: supplier.openingBalance || 0,
      terms: supplier.terms || 'e.g. 30 days',
      address: supplier.address || '',
    })
  }

  function deleteSupplier(supplier) {
    if (!window.confirm(`Delete supplier ${supplier.name}?`)) return
    setSuppliers((current) => current.filter((item) => item.id !== supplier.id))
    if (editing?.id === supplier.id) clearForm()
  }

  const filtered = suppliers.filter((supplier) =>
    `${supplier.name} ${supplier.contact} ${supplier.gstin} ${supplier.mobile}`.toLowerCase().includes(search.toLowerCase()),
  )

  return (
    <>
      <article className="panel supplier-form-panel">
        <div className="supplier-section-title"><h2>{editing ? 'Edit Supplier' : 'Add Supplier'}</h2></div>
        <form onSubmit={saveSupplier} className="supplier-form">
          <div className="supplier-grid">
            <label>Supplier name *<input value={form.name} onChange={(event) => updateField('name', event.target.value)} required /></label>
            <label>Contact person<input value={form.contact} onChange={(event) => updateField('contact', event.target.value)} /></label>
            <label>Mobile<input value={form.mobile} onChange={(event) => updateField('mobile', event.target.value)} /></label>
            <label>WhatsApp<input value={form.whatsapp} onChange={(event) => updateField('whatsapp', event.target.value)} /></label>
            <label>Email<input type="email" value={form.email} onChange={(event) => updateField('email', event.target.value)} /></label>
            <label>GSTIN (15 characters)<input value={form.gstin} maxLength="15" onChange={(event) => updateField('gstin', event.target.value)} placeholder="33ABCDE1234F1Z5" /></label>
            <label>State
              <select value={form.stateCode} onChange={(event) => updateField('stateCode', event.target.value)}>
                {stateOptions.map(([code, state]) => <option key={code} value={code}>{code} - {state}</option>)}
              </select>
            </label>
            <label>PIN code<input value={form.pin} onChange={(event) => updateField('pin', event.target.value)} /></label>
            <label>Opening balance ₹ (we owe)<input type="number" min="0" step="0.01" value={form.openingBalance} onChange={(event) => updateField('openingBalance', event.target.value)} /></label>
            <label>Payment terms<input value={form.terms} onChange={(event) => updateField('terms', event.target.value)} /></label>
            <label className="supplier-address">Address<textarea value={form.address} onChange={(event) => updateField('address', event.target.value)} /></label>
          </div>
          {error && <p className="supplier-error" role="alert">{error}</p>}
          <div className="supplier-form-actions">
            <button type="submit" className="supplier-primary">{editing ? 'Update Supplier' : 'Save Supplier'}</button>
            <button type="button" className="supplier-clear" onClick={clearForm}>Clear</button>
          </div>
        </form>
      </article>

      <article className="panel supplier-list-panel">
        <div className="supplier-search">
          <label htmlFor="supplier-search">Search</label>
          <input id="supplier-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, GSTIN or mobile" />
        </div>
        <div className="tablewrap">
          <table className="supplier-table">
            <thead><tr><th>Supplier</th><th>Contact</th><th>GSTIN</th><th>State</th><th>Terms</th><th>Outstanding</th><th>Actions</th></tr></thead>
            <tbody>
              {filtered.map((supplier) => (
                <tr key={supplier.id}>
                  <td><strong>{supplier.name}</strong>{supplier.address && <small>{supplier.address} {supplier.pin}</small>}</td>
                  <td>{supplier.contact || '-'}{supplier.mobile && <small>{supplier.mobile}</small>}{supplier.whatsapp && <small>WA: {supplier.whatsapp}</small>}</td>
                  <td>{supplier.gstin || 'Unregistered'}</td>
                  <td>{supplier.state || '-'} ({supplier.stateCode || '-'})</td>
                  <td>{supplier.terms || '-'}</td>
                  <td>{formatCurrency(supplier.outstanding ?? supplier.openingBalance ?? 0)}</td>
                  <td><div className="supplier-row-actions"><button type="button" onClick={() => editSupplier(supplier)}>Edit</button><button type="button" className="delete" onClick={() => deleteSupplier(supplier)}>Delete</button></div></td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan="7" className="supplier-empty">No suppliers found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}

function EnterpriseFeature({ feature }) {
  const config = enterpriseFeatureConfig[feature]
  const [records, setRecords] = useState(() => {
    const saved = localStorage.getItem(config.key)
    if (!saved) return config.initial
    try { return JSON.parse(saved) } catch { return config.initial }
  })
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  useEffect(() => {
    localStorage.setItem(config.key, JSON.stringify(records))
  }, [records, config.key])

  function saveRecord(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const record = { id: `${config.key}-${Date.now()}` }
    config.fields.forEach((field) => { record[field] = String(form.get(field) || '').trim() })
    setRecords((current) => [...current, record])
    setModalOpen(false)
  }

  const filtered = records.filter((record) =>
    Object.values(record).join(' ').toLowerCase().includes(search.toLowerCase()),
  )

  return (
    <>
      <div className="inventory-stats">
        <article><span>Total Records</span><strong>{records.length}</strong></article>
        <article><span>Active / Ready</span><strong>{records.filter((record) => record.status === 'Active' || record.status === 'Ready').length}</strong></article>
        <article><span>Search Results</span><strong>{filtered.length}</strong></article>
        <article><span>Section</span><strong>{feature}</strong></article>
      </div>
      <article className="panel inventory-panel">
        <div className="inventory-toolbar">
          <div className="inventory-search"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${feature.toLowerCase()}...`} /></div>
          <button type="button" className="primary-button" onClick={() => setModalOpen(true)}><Icon name="plus" size={17} />{config.addLabel}</button>
        </div>
        <div className="table-wrap">
          <table className="inventory-table feature-table">
            <thead><tr>{config.fields.map((field) => <th key={field}>{field.replace(/([A-Z])/g, ' $1').toUpperCase()}</th>)}</tr></thead>
            <tbody>
              {filtered.map((record) => (
                <tr key={record.id}>{config.fields.map((field) => <td key={field}><strong>{record[field] || '-'}</strong></td>)}</tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={config.fields.length} className="empty-state">No records found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation">
          <section className="product-modal" role="dialog" aria-modal="true">
            <div className="modal-heading"><div><span>New record</span><h2>{config.addLabel}</h2></div><button type="button" onClick={() => setModalOpen(false)}>×</button></div>
            <form onSubmit={saveRecord}>
              <div className="form-grid">
                {config.fields.map((field) => (
                  <label key={field}>{field.charAt(0).toUpperCase() + field.slice(1)}<input name={field} required /></label>
                ))}
              </div>
              <div className="modal-actions"><button type="button" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="primary-button">Save</button></div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}

function reportNumber(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function getReportTax(record) {
  if (['cgst', 'sgst', 'igst'].some((key) => record[key] !== undefined)) {
    return {
      cgst: reportNumber(record.cgst),
      sgst: reportNumber(record.sgst),
      igst: reportNumber(record.igst),
    }
  }

  return (record.items || []).reduce((tax, item) => {
    const taxable = Math.max(0, reportNumber(item.quantity) * reportNumber(item.rate) - reportNumber(item.discount))
    const gst = reportNumber(item.gst)
    if (record.interState || record.supplyType === 'inter' || record.igst) {
      tax.igst += taxable * gst / 100
    } else {
      tax.cgst += taxable * gst / 200
      tax.sgst += taxable * gst / 200
    }
    return tax
  }, { cgst: 0, sgst: 0, igst: 0 })
}

function getReportTaxable(record) {
  if (record.subtotal !== undefined) return reportNumber(record.subtotal)
  if (record.taxable !== undefined) return reportNumber(record.taxable)
  return (record.items || []).reduce((sum, item) =>
    sum + Math.max(0, reportNumber(item.quantity) * reportNumber(item.rate) - reportNumber(item.discount)),
  0)
}

function getReportDate(record) {
  return getInvoiceDateInputValue({ date: record.date, createdAt: record.createdAt })
}

function getPurchaseWeight(purchase) {
  if (purchase.totalWeight !== undefined) return reportNumber(purchase.totalWeight)
  return (purchase.items || []).reduce((total, item) => {
    const multiplier = item.weightUnit === 'g' ? 0.001
      : item.weightUnit === 'mg' ? 0.000001
        : item.weightUnit === 'quintal' ? 100
          : item.weightUnit === 'tonne' ? 1000
            : item.weightUnit === 'kg' ? 1 : 0
    return total + reportNumber(item.quantity) * reportNumber(item.weight) * multiplier
  }, 0)
}

function reportCsvCell(value) {
  const text = String(value ?? '')
  return `"${text.replace(/"/g, '""')}"`
}

function downloadReportFile(filename, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

async function createReportPdfBlob(element) {
  if (!element) throw new Error('The report layout could not be found for PDF export.')
  const { default: html2pdf } = await import('html2pdf.js')
  document.body.classList.add('report-pdf-export')
  try {
    await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)))
    return await html2pdf().set({
      margin: 8,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 1.5, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(element).outputPdf('blob')
  } finally {
    document.body.classList.remove('report-pdf-export')
  }
}

async function saveDesktopReportFiles(reportName, csv, element) {
  const pdfBlob = await createReportPdfBlob(element)
  return window.offlineFiles.saveReportFiles({
    reportName,
    csv,
    pdf: await pdfBlob.arrayBuffer(),
    moduleData: collectModuleData(),
  })
}

function GSTStockReports() {
  const today = getLocalDateInputValue()
  const currentYear = Number(today.slice(0, 4))
  const reportRef = useRef(null)
  const [invoices] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-invoices') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [purchases] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-purchases-full') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [payments] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-supplier-payment-records') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [products] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-products') || 'null')
      return Array.isArray(saved) ? saved : initialProducts
    } catch {
      return initialProducts
    }
  })
  const [fromDate, setFromDate] = useState(`${currentYear}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [appliedRange, setAppliedRange] = useState({ from: `${currentYear}-01-01`, to: today })
  const [reportYear, setReportYear] = useState(String(currentYear))
  const [error, setError] = useState('')
  const [reportSaveStatus, setReportSaveStatus] = useState('')
  const [reportSaveError, setReportSaveError] = useState('')
  const [isSavingReport, setIsSavingReport] = useState(false)

  const reportInvoices = invoices.filter((invoice) => {
    const date = getReportDate(invoice)
    return date && date >= appliedRange.from && date <= appliedRange.to
  })
  const reportPurchases = purchases.filter((purchase) => {
    const date = getReportDate(purchase)
    return date && date >= appliedRange.from && date <= appliedRange.to
  })
  const reportPayments = payments.filter((payment) => {
    const date = getReportDate(payment)
    return date && date >= appliedRange.from && date <= appliedRange.to
  })
  const yearOptions = [...new Set([
    currentYear,
    ...invoices.map((invoice) => Number(getReportDate(invoice).slice(0, 4))).filter(Boolean),
    ...purchases.map((purchase) => Number(getReportDate(purchase).slice(0, 4))).filter(Boolean),
  ])].sort((a, b) => b - a)

  function applyDateRange(event) {
    event.preventDefault()
    if (!fromDate || !toDate) {
      setError('Select both report dates.')
      return
    }
    if (fromDate > toDate) {
      setError('The start date must be on or before the end date.')
      return
    }
    setAppliedRange({ from: fromDate, to: toDate })
    setError('')
  }

  function summarize(invoicesForPeriod, purchasesForPeriod, paymentsForPeriod) {
    const sales = invoicesForPeriod.reduce((total, invoice) => {
      const tax = getReportTax(invoice)
      total.taxable += getReportTaxable(invoice)
      total.cgst += tax.cgst
      total.sgst += tax.sgst
      total.igst += tax.igst
      return total
    }, { taxable: 0, cgst: 0, sgst: 0, igst: 0 })
    const purchaseTotals = purchasesForPeriod.reduce((total, purchase) => {
      const tax = getReportTax(purchase)
      total.taxable += getReportTaxable(purchase)
      total.cgst += tax.cgst
      total.sgst += tax.sgst
      total.igst += tax.igst
      total.weight += getPurchaseWeight(purchase)
      return total
    }, { taxable: 0, cgst: 0, sgst: 0, igst: 0, weight: 0 })
    const paidToSuppliers = paymentsForPeriod.reduce((total, payment) => total + reportNumber(payment.amount), 0)
    return { sales, purchases: purchaseTotals, paidToSuppliers }
  }

  const periodSummary = summarize(reportInvoices, reportPurchases, reportPayments)
  const monthRows = Array.from({ length: 12 }, (_, index) => {
    const monthKey = `${reportYear}-${String(index + 1).padStart(2, '0')}`
    const monthInvoices = invoices.filter((invoice) => getReportDate(invoice).startsWith(monthKey))
    const monthPurchases = purchases.filter((purchase) => getReportDate(purchase).startsWith(monthKey))
    const monthPayments = payments.filter((payment) => getReportDate(payment).startsWith(monthKey))
    return {
      month: new Date(Number(reportYear), index, 1).toLocaleDateString('en-IN', { month: 'long' }),
      invoiceCount: monthInvoices.length,
      purchaseCount: monthPurchases.length,
      ...summarize(monthInvoices, monthPurchases, monthPayments),
    }
  })
  const monthlyTotals = monthRows.reduce((total, row) => {
    total.invoiceCount += row.invoiceCount
    total.purchaseCount += row.purchaseCount
    total.sales.taxable += row.sales.taxable
    total.sales.cgst += row.sales.cgst
    total.sales.sgst += row.sales.sgst
    total.sales.igst += row.sales.igst
    total.purchases.taxable += row.purchases.taxable
    total.purchases.cgst += row.purchases.cgst
    total.purchases.sgst += row.purchases.sgst
    total.purchases.igst += row.purchases.igst
    total.purchases.weight += row.purchases.weight
    total.paidToSuppliers += row.paidToSuppliers
    return total
  }, {
    invoiceCount: 0,
    purchaseCount: 0,
    sales: { taxable: 0, cgst: 0, sgst: 0, igst: 0 },
    purchases: { taxable: 0, cgst: 0, sgst: 0, igst: 0, weight: 0 },
    paidToSuppliers: 0,
  })
  const stockValue = products.reduce((total, product) =>
    total + reportNumber(product.stock) * reportNumber(product.purchasePrice),
  0)
  const purchaseRegister = [...reportPurchases].sort((a, b) => getReportDate(a).localeCompare(getReportDate(b)))

  function monthlyExportRows() {
    const headers = ['Month', 'Sales bills', 'Sales taxable', 'Sales CGST', 'Sales SGST', 'Sales IGST', 'Purchase invoices', 'Purchase taxable', 'Purchase CGST', 'Purchase SGST', 'Purchase IGST', 'Purchase weight (kg)', 'Paid to suppliers']
    const rows = monthRows.map((row) => [
      row.month, row.invoiceCount, row.sales.taxable, row.sales.cgst, row.sales.sgst, row.sales.igst,
      row.purchaseCount, row.purchases.taxable, row.purchases.cgst, row.purchases.sgst, row.purchases.igst,
      row.purchases.weight, row.paidToSuppliers,
    ])
    rows.push([
      'TOTAL YEAR', monthlyTotals.invoiceCount, monthlyTotals.sales.taxable, monthlyTotals.sales.cgst,
      monthlyTotals.sales.sgst, monthlyTotals.sales.igst, monthlyTotals.purchaseCount,
      monthlyTotals.purchases.taxable, monthlyTotals.purchases.cgst, monthlyTotals.purchases.sgst,
      monthlyTotals.purchases.igst, monthlyTotals.purchases.weight, monthlyTotals.paidToSuppliers,
    ])
    return [headers, ...rows]
  }

  async function saveReportArtifacts(reportName, csv) {
    setReportSaveError('')
    setReportSaveStatus('')
    setIsSavingReport(true)
    try {
      const files = await saveDesktopReportFiles(reportName, csv, reportRef.current)
      setReportSaveStatus(`Saved ${files.pdfFileName} and ${files.csvFileName} in the ${files.folderName} folder.`)
    } catch (saveError) {
      setReportSaveError(saveError.message || 'Could not save the report files.')
    } finally {
      setIsSavingReport(false)
    }
  }

  async function exportMonthlyCsv() {
    const csv = `\uFEFF${monthlyExportRows().map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}`
    if (window.offlineFiles) {
      await saveReportArtifacts(`monthly-gst-stock-${reportYear}`, csv)
      return
    }
    downloadReportFile(`monthly-gst-stock-${reportYear}.csv`, csv, 'text/csv;charset=utf-8')
  }

  function exportMonthlyExcel() {
    const [headers, ...rows] = monthlyExportRows()
    const table = `<table><thead><tr>${headers.map((value) => `<th>${value}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${String(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    downloadReportFile(`monthly-gst-stock-${reportYear}.xls`, `\uFEFF<html><head><meta charset="utf-8"></head><body>${table}</body></html>`, 'application/vnd.ms-excel;charset=utf-8')
    if (window.offlineFiles) {
      const csv = `\uFEFF${monthlyExportRows().map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}`
      saveReportArtifacts(`monthly-gst-stock-${reportYear}`, csv)
    }
  }

  async function printReport() {
    if (window.offlineFiles) {
      const csv = `\uFEFF${monthlyExportRows().map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}`
      await saveReportArtifacts(`gst-stock-report-${appliedRange.from}-to-${appliedRange.to}`, csv)
    }
    const className = 'print-gst-stock-report'
    const clearPrintClass = () => document.body.classList.remove(className)
    window.addEventListener('afterprint', clearPrintClass, { once: true })
    document.body.classList.add(className)
    window.print()
  }

  return (
    <div ref={reportRef} className="gst-stock-report">
      <form className="panel report-date-filter" onSubmit={applyDateRange}>
        <label>From<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label>To<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        <button type="submit" className="primary-button">Show</button>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>

      <article className="panel report-card monthly-report-card">
        <div className="report-card-heading">
          <h2>Monthly Summary / GST &amp; Purchase Register</h2>
          <div className="report-export-actions">
            <label>Year<select value={reportYear} onChange={(event) => setReportYear(event.target.value)}>
              {yearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
            </select></label>
            <button type="button" className="report-export-csv" onClick={exportMonthlyCsv} disabled={isSavingReport}>Export CSV</button>
            <button type="button" className="report-export-excel" onClick={exportMonthlyExcel} disabled={isSavingReport}>Export Excel</button>
            <button type="button" className="report-export-print" onClick={printReport} disabled={isSavingReport}>Print / Save as PDF</button>
          </div>
          {reportSaveStatus && <p className="report-save-status" role="status">{reportSaveStatus}</p>}
          {reportSaveError && <p className="report-save-error" role="alert">{reportSaveError}</p>}
        </div>
        <div className="table-wrap">
          <table className="gst-monthly-table">
            <thead><tr>
              <th>Month</th><th>Bills</th><th>Sales taxable</th><th>Sales CGST</th><th>Sales SGST</th><th>Sales IGST</th>
              <th>Purchases</th><th>Purchase taxable</th><th>Purchase CGST</th><th>Purchase SGST</th><th>Purchase IGST</th>
              <th>Purchase weight (kg)</th><th>Paid to suppliers</th>
            </tr></thead>
            <tbody>
              {monthRows.map((row) => (
                <tr key={row.month}>
                  <td>{row.month}</td><td>{row.invoiceCount}</td><td>{formatBillCurrency(row.sales.taxable)}</td>
                  <td>{formatBillCurrency(row.sales.cgst)}</td><td>{formatBillCurrency(row.sales.sgst)}</td><td>{formatBillCurrency(row.sales.igst)}</td>
                  <td>{row.purchaseCount}</td><td>{formatBillCurrency(row.purchases.taxable)}</td>
                  <td>{formatBillCurrency(row.purchases.cgst)}</td><td>{formatBillCurrency(row.purchases.sgst)}</td><td>{formatBillCurrency(row.purchases.igst)}</td>
                  <td>{row.purchases.weight ? row.purchases.weight.toFixed(2) : '—'}</td><td>{row.paidToSuppliers ? formatBillCurrency(row.paidToSuppliers) : '—'}</td>
                </tr>
              ))}
              <tr className="report-total-row">
                <td>TOTAL {reportYear}</td><td>{monthlyTotals.invoiceCount}</td><td>{formatBillCurrency(monthlyTotals.sales.taxable)}</td>
                <td>{formatBillCurrency(monthlyTotals.sales.cgst)}</td><td>{formatBillCurrency(monthlyTotals.sales.sgst)}</td><td>{formatBillCurrency(monthlyTotals.sales.igst)}</td>
                <td>{monthlyTotals.purchaseCount}</td><td>{formatBillCurrency(monthlyTotals.purchases.taxable)}</td>
                <td>{formatBillCurrency(monthlyTotals.purchases.cgst)}</td><td>{formatBillCurrency(monthlyTotals.purchases.sgst)}</td><td>{formatBillCurrency(monthlyTotals.purchases.igst)}</td>
                <td>{monthlyTotals.purchases.weight.toFixed(2)}</td><td>{formatBillCurrency(monthlyTotals.paidToSuppliers)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="report-note">Monthly figures are grouped by invoice and payment date. Scroll horizontally to view all columns.</p>
      </article>

      <article className="panel report-card">
        <h2>GST Summary ({appliedRange.from} to {appliedRange.to})</h2>
        <div className="table-wrap">
          <table className="gst-summary-table">
            <thead><tr><th></th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Total GST</th></tr></thead>
            <tbody>
              <tr><td>Sales (output)</td><td>{formatBillCurrency(periodSummary.sales.taxable)}</td><td>{formatBillCurrency(periodSummary.sales.cgst)}</td><td>{formatBillCurrency(periodSummary.sales.sgst)}</td><td>{formatBillCurrency(periodSummary.sales.igst)}</td><td>{formatBillCurrency(periodSummary.sales.cgst + periodSummary.sales.sgst + periodSummary.sales.igst)}</td></tr>
              <tr><td>Purchases (input)</td><td>{formatBillCurrency(periodSummary.purchases.taxable)}</td><td>{formatBillCurrency(periodSummary.purchases.cgst)}</td><td>{formatBillCurrency(periodSummary.purchases.sgst)}</td><td>{formatBillCurrency(periodSummary.purchases.igst)}</td><td>{formatBillCurrency(periodSummary.purchases.cgst + periodSummary.purchases.sgst + periodSummary.purchases.igst)}</td></tr>
              <tr className="report-total-row"><td>Net GST payable</td><td>—</td><td>{formatBillCurrency(periodSummary.sales.cgst - periodSummary.purchases.cgst)}</td><td>{formatBillCurrency(periodSummary.sales.sgst - periodSummary.purchases.sgst)}</td><td>{formatBillCurrency(periodSummary.sales.igst - periodSummary.purchases.igst)}</td><td>{formatBillCurrency(periodSummary.sales.cgst + periodSummary.sales.sgst + periodSummary.sales.igst - periodSummary.purchases.cgst - periodSummary.purchases.sgst - periodSummary.purchases.igst)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="report-note">Input tax credit is shown as a summary only; confirm eligibility with your tax professional.</p>
      </article>

      <article className="panel report-card">
        <h2>Purchase GST Register (supplier-wise)</h2>
        <div className="table-wrap">
          <table className="gst-register-table">
            <thead><tr><th>Date</th><th>Supplier</th><th>GSTIN</th><th>Invoice</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>Total</th></tr></thead>
            <tbody>
              {purchaseRegister.map((purchase) => {
                const tax = getReportTax(purchase)
                return <tr key={purchase.id || `${purchase.number}-${purchase.date}`}>
                  <td>{purchase.date || '-'}</td><td>{purchase.supplier?.name || '-'}</td><td>{purchase.supplier?.gstin || '-'}</td>
                  <td>{purchase.number || '-'}</td><td>{formatBillCurrency(getReportTaxable(purchase))}</td>
                  <td>{formatBillCurrency(tax.cgst)}</td><td>{formatBillCurrency(tax.sgst)}</td><td>{formatBillCurrency(tax.igst)}</td>
                  <td>{formatBillCurrency(purchase.total ?? getReportTaxable(purchase) + tax.cgst + tax.sgst + tax.igst)}</td>
                </tr>
              })}
              {purchaseRegister.length === 0 && <tr><td colSpan="9" className="empty-state">No purchases in this date range</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      <article className="panel report-card">
        <h2>Stock Report</h2>
        <div className="table-wrap">
          <table className="gst-stock-table">
            <thead><tr><th>Product</th><th>HSN</th><th>Stock</th><th>Purchase price</th><th>Stock value</th><th>Status</th></tr></thead>
            <tbody>
              {products.map((product) => {
                const stock = reportNumber(product.stock)
                const status = stock <= 0 ? 'Out of stock' : stock <= 20 ? 'Low' : 'OK'
                return <tr key={product.id}>
                  <td>{product.name}</td><td>{product.hsn || '—'}</td><td>{stock}</td>
                  <td>{formatBillCurrency(product.purchasePrice)}</td><td>{formatBillCurrency(stock * reportNumber(product.purchasePrice))}</td>
                  <td><span className={`report-stock-status ${status === 'OK' ? 'ok' : status === 'Low' ? 'low' : 'out'}`}>{status}</span></td>
                </tr>
              })}
              {products.length === 0 && <tr><td colSpan="6" className="empty-state">No products in inventory</td></tr>}
              <tr className="report-total-row"><td colSpan="4">Total stock value</td><td>{formatBillCurrency(stockValue)}</td><td></td></tr>
            </tbody>
          </table>
        </div>
      </article>
    </div>
  )
}

function getLocalDateInputValue() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function purchaseBalance(purchase) {
  if (purchase.balance !== undefined) return Number(purchase.balance || 0)
  return Math.max(0, Number(purchase.total || 0) - Number(purchase.paid || 0))
}

function SupplierPaymentManagement() {
  const [suppliers] = useState(() => {
    const saved = localStorage.getItem('ske-suppliers')
    if (!saved) return initialSuppliers
    try {
      const parsed = JSON.parse(saved)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [purchases, setPurchases] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-purchases-full') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [payments, setPayments] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-supplier-payment-records') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [supplierId, setSupplierId] = useState('')
  const [against, setAgainst] = useState('general')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(getLocalDateInputValue)
  const [mode, setMode] = useState('Cash')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    localStorage.setItem('ske-purchases-full', JSON.stringify(purchases))
  }, [purchases])

  useEffect(() => {
    localStorage.setItem('ske-supplier-payment-records', JSON.stringify(payments))
  }, [payments])

  const selectedSupplier = suppliers.find((supplier) => supplier.id === supplierId)
  const availablePurchases = purchases.filter((purchase) =>
    purchase.supplier?.id === supplierId && purchaseBalance(purchase) > 0,
  )

  function getOutstanding(supplier) {
    const purchaseTotal = purchases
      .filter((purchase) => purchase.supplier?.id === supplier.id)
      .reduce((total, purchase) => total + purchaseBalance(purchase), 0)
    const generalPayments = payments
      .filter((payment) => payment.supplierId === supplier.id && !payment.againstPurchaseId)
      .reduce((total, payment) => total + Number(payment.amount || 0), 0)
    return Number(supplier.openingBalance || 0) + purchaseTotal - generalPayments
  }

  function recordPayment(event) {
    event.preventDefault()
    setError('')
    setSuccess('')
    const paymentAmount = Number(amount)
    if (!selectedSupplier) {
      setError('Select a supplier.')
      return
    }
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      setError('Enter a payment amount greater than zero.')
      return
    }
    if (!date) {
      setError('Select a payment date.')
      return
    }

    const purchase = against === 'general'
      ? null
      : availablePurchases.find((entry) => entry.id === against)
    if (against !== 'general' && !purchase) {
      setError('Select a valid purchase invoice.')
      return
    }
    if (purchase && paymentAmount > purchaseBalance(purchase)) {
      setError(`Payment cannot exceed the invoice balance of ${formatBillCurrency(purchaseBalance(purchase))}.`)
      return
    }

    const payment = {
      id: `supplier-payment-${Date.now()}`,
      supplierId: selectedSupplier.id,
      supplierName: selectedSupplier.name,
      supplierGstin: selectedSupplier.gstin || '',
      againstPurchaseId: purchase?.id || '',
      against: purchase ? `Purchase invoice ${purchase.number}` : 'Opening balance / general',
      amount: paymentAmount,
      date,
      mode,
      note: note.trim(),
      createdAt: new Date().toISOString(),
    }
    setPayments((current) => [payment, ...current])
    if (purchase) {
      setPurchases((current) => current.map((entry) => {
        if (entry.id !== purchase.id) return entry
        const paid = Number(entry.paid || 0) + paymentAmount
        const balance = Math.max(0, Number(entry.total || 0) - paid)
        return { ...entry, paid, balance, status: balance === 0 ? 'Paid' : 'Partial' }
      }))
    }
    setAmount('')
    setNote('')
    setAgainst('general')
    setSuccess(`Payment of ${formatBillCurrency(paymentAmount)} recorded for ${selectedSupplier.name}.`)
  }

  return (
    <div className="supplier-payment-module">
      <article className="panel supplier-payment-form-panel">
        <form onSubmit={recordPayment}>
          <div className="supplier-payment-grid">
            <label>Supplier<select value={supplierId} onChange={(event) => { setSupplierId(event.target.value); setAgainst('general') }} required>
              <option value="">Select supplier</option>
              {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </select></label>
            <label>Against<select value={against} onChange={(event) => setAgainst(event.target.value)}>
              <option value="general">Opening balance / general</option>
              {availablePurchases.map((purchase) => <option key={purchase.id} value={purchase.id}>Purchase invoice {purchase.number} - Balance {formatBillCurrency(purchaseBalance(purchase))}</option>)}
            </select></label>
            <label>Amount ₹<input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
            <label>Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
            <label>Mode<select value={mode} onChange={(event) => setMode(event.target.value)}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label>
            <label>Note / reference<input value={note} onChange={(event) => setNote(event.target.value)} /></label>
          </div>
          {error && <p className="supplier-error" role="alert">{error}</p>}
          {success && <p className="supplier-payment-success" role="status">{success}</p>}
          <button type="submit" className="supplier-payment-submit">Record Payment</button>
        </form>
      </article>

      <article className="panel supplier-payment-list-panel">
        <h2>Outstanding by Supplier</h2>
        <div className="table-wrap">
          <table className="supplier-payment-table">
            <thead><tr><th>Supplier</th><th>GSTIN</th><th>Outstanding</th></tr></thead>
            <tbody>
              {suppliers.map((supplier) => {
                const outstanding = getOutstanding(supplier)
                return <tr key={supplier.id}>
                  <td>{supplier.name}</td>
                  <td>{supplier.gstin || '-'}</td>
                  <td className={outstanding < 0 ? 'supplier-credit' : ''}>{outstanding < 0 ? `Advance ${formatBillCurrency(Math.abs(outstanding))}` : formatBillCurrency(outstanding)}</td>
                </tr>
              })}
              {suppliers.length === 0 && <tr><td colSpan="3" className="empty-state">No suppliers found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>

      <article className="panel supplier-payment-list-panel">
        <h2>Payment History</h2>
        <div className="table-wrap">
          <table className="supplier-payment-table">
            <thead><tr><th>Date</th><th>Supplier</th><th>Against</th><th>Mode</th><th>Amount</th></tr></thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>{new Date(`${payment.date}T00:00:00`).toLocaleDateString('en-IN')}</td>
                  <td>{payment.supplierName}</td>
                  <td>{payment.against}</td>
                  <td>{payment.mode}</td>
                  <td>{formatBillCurrency(payment.amount)}</td>
                </tr>
              ))}
              {payments.length === 0 && <tr><td colSpan="5" className="empty-state">No payments recorded yet</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  )
}

function BillPreparation() {
  const [products, setProducts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ske-products') || '[]') } catch { return initialProducts }
  })
  const [invoices, setInvoices] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ske-invoices') || '[]') } catch { return [] }
  })
  const [customers, setCustomers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-customers') || 'null')
      return Array.isArray(saved) ? saved : initialCustomers
    } catch {
      return initialCustomers
    }
  })
  const [companyDetails] = useState(() => {
    try {
      return { ...companyDefaults, ...JSON.parse(localStorage.getItem('ske-company-settings') || '{}') }
    } catch {
      return companyDefaults
    }
  })
  const [selectedCustomerId, setSelectedCustomerId] = useState('new')
  const [buyer, setBuyer] = useState({ name: '', mobile: '', email: '', gstin: '', address: '' })
  const [gstEnabled, setGstEnabled] = useState(true)
  const [placeOfSupply, setPlaceOfSupply] = useState(sellerStateCode)
  const supplyType = placeOfSupply && placeOfSupply !== sellerStateCode ? 'inter' : 'intra'
  const [lines, setLines] = useState([])
  const [draftLine, setDraftLine] = useState({ productId: '', quantity: 1, discount: 0 })
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [generatedBill, setGeneratedBill] = useState(null)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [deliveryMessage, setDeliveryMessage] = useState('')

  useEffect(() => {
    localStorage.setItem('ske-products', JSON.stringify(products))
  }, [products])

  useEffect(() => {
    localStorage.setItem('ske-invoices', JSON.stringify(invoices))
  }, [invoices])

  useEffect(() => {
    localStorage.setItem('ske-customers', JSON.stringify(customers))
  }, [customers])

  useEffect(() => {
    if (!isFirebaseConfigured || !db) return

    async function loadCustomers() {
      try {
        const snapshot = await getDocs(collection(db, 'customers'))
        if (!snapshot.empty) {
          const firestoreCustomers = snapshot.docs.map((document) => {
            const customer = document.data()
            return {
              id: document.id,
              customerCode: customer.customerCode || document.id,
              name: customer.name || '',
              phone: customer.phone || customer.mobile || '',
              email: customer.email || '',
              gst: customer.gst || customer.gstin || '',
              address: customer.address || '',
              state: customer.state || '',
            }
          })
          setCustomers((current) => {
            const firestoreNames = new Set(firestoreCustomers.map((customer) => customer.name.trim().toLowerCase()))
            const localCustomers = current.filter((customer) =>
              customer.id.startsWith('local-customer-') &&
              !firestoreNames.has(customer.name.trim().toLowerCase()),
            )
            return [...firestoreCustomers, ...localCustomers]
          })
        }
      } catch {
        setError('Firestore unavailable. Using local customer records.')
      }
    }

    loadCustomers()
  }, [])

  function selectCustomer(id) {
    setSelectedCustomerId(id)
    if (id === 'new') {
      setBuyer({ name: '', mobile: '', email: '', gstin: '', address: '' })
      setPlaceOfSupply(sellerStateCode)
      return
    }

    const customer = customers.find((entry) => entry.id === id)
    if (!customer) return
    setBuyer({
      name: customer.name || '',
      mobile: customer.phone || customer.mobile || '',
      email: customer.email || '',
      gstin: customer.gst || customer.gstin || '',
      address: customer.address || '',
    })
    setPlaceOfSupply(getCustomerStateCode(customer))
  }

  function updateBuyerGstin(value) {
    setBuyer((current) => ({ ...current, gstin: value }))
    const code = value.trim().slice(0, 2)
    if (stateByCode[code]) setPlaceOfSupply(code)
  }

  function startNewBill() {
    const hasDraft = buyer.name.trim() || lines.length > 0 || draftLine.productId
    if (hasDraft && !window.confirm('Start a new bill? Current bill details will be cleared.')) return

    setSelectedCustomerId('new')
    setBuyer({ name: '', mobile: '', email: '', gstin: '', address: '' })
    setLines([])
    setDraftLine({ productId: '', quantity: 1, discount: 0 })
    setGstEnabled(true)
    setPlaceOfSupply(sellerStateCode)
    setGeneratedBill(null)
    setPreview(null)
    setError('')
    setDeliveryMessage('')
  }

  function updateDraftLine(field, value) {
    setDraftLine((current) => ({ ...current, [field]: value }))
  }

  function addLine() {
    const product = products.find((entry) => entry.id === draftLine.productId)
    const quantity = Number(draftLine.quantity)
    if (!product || quantity <= 0) {
      setError('Select a product and enter a valid quantity.')
      return
    }
    const alreadyOnBill = lines
      .filter((line) => line.productId === product.id)
      .reduce((sum, line) => sum + Number(line.quantity || 0), 0)
    if (alreadyOnBill + quantity > Number(product.stock || 0)) {
      setError(`Only ${product.stock || 0} units available for ${product.name}${alreadyOnBill ? ` (${alreadyOnBill} already on this bill)` : ''}`)
      return
    }

    setError('')
    setLines((current) => [...current, {
      id: Date.now(),
      productId: product.id,
      quantity,
      discount: Number(draftLine.discount || 0),
    }])
    setDraftLine({ productId: '', quantity: 1, discount: 0 })
  }

  const totals = lines.reduce((result, line) => {
    const product = products.find((entry) => entry.id === line.productId)
    if (!product) return result
    const gross = Number(line.quantity || 0) * Number(product.salePrice || 0)
    const taxable = Math.max(0, gross - Number(line.discount || 0))
    const gst = gstEnabled ? Number(product.gst || 0) : 0
    result.subtotal += gross
    result.discount += Number(line.discount || 0)
    result.taxable += taxable
    if (supplyType === 'inter') result.igst += taxable * gst / 100
    else {
      result.cgst += taxable * (gst / 2) / 100
      result.sgst += taxable * (gst / 2) / 100
    }
    return result
  }, { subtotal: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 })
  Object.keys(totals).forEach((key) => { totals[key] = roundMoney(totals[key]) })
  totals.total = roundMoney(totals.taxable + totals.cgst + totals.sgst + totals.igst)

  useEffect(() => {
    const upiId = import.meta.env.VITE_UPI_ID || companyDetails.upiId
    const amount = generatedBill ? generatedBill.grandTotal : totals.total
    const upiUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(companyDetails.name)}&am=${Number(amount).toFixed(2)}&cu=INR`
    QRCode.toDataURL(upiUri, { width: 160, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''))
  }, [companyDetails.name, companyDetails.upiId, generatedBill, totals.total])

  async function generateBill() {
    setError('')
    if (!buyer.name.trim()) {
      setError('Customer name is required.')
      return
    }
    if (lines.length === 0) {
      setError('Add at least one product.')
      return
    }
    if (!placeOfSupply) {
      setError('Select the Place of Supply for this customer.')
      return
    }
    if (gstEnabled && (!companyDetails.gstin.trim() || !companyDetails.address.trim())) {
      setError('A GST bill needs your Seller GSTIN and address. An administrator must fill them in Settings first.')
      return
    }

    try {
      const validLines = lines.filter((line) => line.productId)
      const invoiceItems = validLines.map((line) => {
        const product = products.find((entry) => entry.id === line.productId)
        const quantity = Number(line.quantity || 0)
        const discount = Number(line.discount || 0)
        const billedQuantity = validLines
          .filter((entry) => entry.productId === line.productId)
          .reduce((sum, entry) => sum + Number(entry.quantity || 0), 0)
        if (billedQuantity > Number(product?.stock || 0)) {
          throw new Error(`Only ${product?.stock || 0} units available for ${product?.name}`)
        }
        return {
          productId: product.id,
          name: product.name,
          hsn: product.hsn || '',
          quantity,
          rate: Number(product.salePrice || 0),
          discount,
          gst: gstEnabled ? Number(product.gst || 0) : 0,
        }
      })
      const now = Date.now()
      const date = new Date(now)
      const invoice = {
        id: `invoice-${now}`,
        number: issueInvoiceNumber(gstEnabled, date, invoices),
        date: date.toLocaleDateString('en-IN'),
        time: date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        customer: {
          ...buyer,
          name: buyer.name.trim(),
          mobile: buyer.mobile.trim(),
          gst: buyer.gstin.trim().toUpperCase(),
        },
        placeOfSupply: stateByCode[placeOfSupply],
        taxType: gstEnabled ? 'GST' : 'Non-GST',
        supplyType,
        gstOn: gstEnabled,
        stockDeducted: true,
        items: invoiceItems,
        grossSubtotal: totals.subtotal,
        subtotal: totals.taxable,
        discount: totals.discount,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        totalTax: roundMoney(totals.cgst + totals.sgst + totals.igst),
        grandTotal: totals.total,
        status: 'Pending',
        paymentMethod: 'UPI',
        paymentReference: '',
        createdAt: date.toISOString(),
      }

      setProducts((current) => current.map((product) => {
        const sold = invoiceItems
          .filter((item) => item.productId === product.id)
          .reduce((sum, item) => sum + item.quantity, 0)
        return sold ? { ...product, stock: Math.max(0, Number(product.stock || 0) - sold) } : product
      }))

      const existingCustomer = customers.find((customer) =>
        customer.id === selectedCustomerId ||
        (selectedCustomerId === 'new' && customer.name.trim().toLowerCase() === buyer.name.trim().toLowerCase()),
      )
      const customerData = {
        customerCode: existingCustomer?.customerCode || createNextCustomerCode(customers),
        name: buyer.name.trim(),
        phone: buyer.mobile.trim(),
        email: buyer.email.trim(),
        gst: buyer.gstin.trim().toUpperCase(),
        address: buyer.address.trim(),
        state: stateByCode[getCustomerStateCode(existingCustomer || {})] || stateByCode[placeOfSupply],
      }
      const savedCustomer = existingCustomer
        ? { ...existingCustomer, ...customerData }
        : { id: `local-customer-${now}`, ...customerData }

      let finalCustomer = savedCustomer
      if (isFirebaseConfigured && db) {
        try {
          if (!existingCustomer || existingCustomer.id.startsWith('local-customer-')) {
            const reference = await addDoc(collection(db, 'customers'), customerData)
            finalCustomer = { ...savedCustomer, id: reference.id }
          } else if (!existingCustomer.id.startsWith('customer-')) {
            await updateDoc(doc(db, 'customers', existingCustomer.id), customerData)
          }
        } catch {
          setError(`Bill generated. Customer details were updated locally, but could not synchronize ${existingCustomer ? 'updates' : 'the new customer'} to Firestore.`)
        }
      }

      const updatedCustomers = existingCustomer
        ? customers.map((customer) => customer.id === existingCustomer.id ? finalCustomer : customer)
        : [finalCustomer, ...customers]
      setCustomers(updatedCustomers)
      localStorage.setItem('ske-customers', JSON.stringify(updatedCustomers))
      invoice.customer = {
        ...invoice.customer,
        id: finalCustomer.id,
        customerCode: finalCustomer.customerCode,
        phone: customerData.phone,
        email: customerData.email,
        address: customerData.address,
        gst: customerData.gst,
        state: customerData.state,
      }

      setInvoices((current) => [invoice, ...current])
      setGeneratedBill(invoice)
      setDeliveryMessage('')
      setLines([])
      setDraftLine({ productId: '', quantity: 1, discount: 0 })
      setSelectedCustomerId('new')
      setPlaceOfSupply(sellerStateCode)
      setBuyer({ name: '', mobile: '', email: '', gstin: '', address: '' })
    } catch (billError) {
      setError(billError.message)
    }
  }

  function printPreview() {
    window.print()
  }

  function printBill(invoice) {
    setPreview(invoice)
    window.setTimeout(() => window.print(), 100)
  }

  function sendBillWhatsApp(invoice) {
    if (isOfflineDesktopBuild) {
      setError('WhatsApp delivery requires an internet connection and is unavailable in offline mode.')
      return
    }
    const phone = String(invoice.customer?.mobile || invoice.customer?.phone || '').replace(/\D/g, '')
    if (!phone) {
      setError('Customer phone number is required for WhatsApp delivery.')
      return
    }

    const whatsappPhone = phone.length === 10 ? `91${phone}` : phone
    const message = [
      'Shree Krishna Enterprise',
      `Bill: ${invoice.number}`,
      `Date: ${invoice.date}`,
      `Customer: ${invoice.customer?.name || ''}`,
      `Amount payable: ${formatCurrency(invoice.grandTotal)}`,
      'Thank you for your business.',
    ].join('\n')
    window.open(`https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
    setError('')
    setDeliveryMessage('WhatsApp opened with the bill details.')
  }

  async function sendBillEmail(invoice) {
    if (isOfflineDesktopBuild) {
      setError('Email delivery requires an internet connection and is unavailable in offline mode.')
      return
    }
    const endpoint = import.meta.env.VITE_INVOICE_EMAIL_API_URL
    if (!endpoint) {
      setError('Email API is not configured. Set VITE_INVOICE_EMAIL_API_URL.')
      return
    }
    if (!invoice.customer?.email) {
      setError('Customer email address is required.')
      return
    }

    setError('')
    setDeliveryMessage('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: invoice.customer.email,
          subject: `Bill ${invoice.number} - Shree Krishna Enterprise`,
          invoice,
        }),
      })
      if (!response.ok) throw new Error(`Email service returned ${response.status}`)
      setDeliveryMessage(`Bill email sent to ${invoice.customer.email}.`)
    } catch (deliveryError) {
      setError(`Could not send email: ${deliveryError.message}`)
    }
  }

  return (
    <>
      <article className="panel bill-preparation">
        <div className="bill-section-heading">
          <h2>Customer name / Buyer details</h2>
          <button type="button" className="bill-new-button" onClick={startNewBill}><Icon name="plus" size={14} />New Bill</button>
        </div>
        <div className="bill-buyer-grid">
          <label>Saved customer<select value={selectedCustomerId} onChange={(event) => selectCustomer(event.target.value)}><option value="new">New customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` - ${customer.phone}` : ''}</option>)}</select></label>
          {(selectedCustomerId === 'new' || buyer.name) && <>
            {selectedCustomerId === 'new' && <label>Customer name *<input value={buyer.name} onChange={(event) => setBuyer((current) => ({ ...current, name: event.target.value }))} /></label>}
            <label>Mobile / WhatsApp number (with country code)<input value={buyer.mobile} onChange={(event) => setBuyer((current) => ({ ...current, mobile: event.target.value }))} placeholder="91XXXXXXXXXX" readOnly={selectedCustomerId !== 'new'} /></label>
            <label>Email<input type="email" value={buyer.email} onChange={(event) => setBuyer((current) => ({ ...current, email: event.target.value }))} readOnly={selectedCustomerId !== 'new'} /></label>
            <label>Buyer GSTIN (optional)<input value={buyer.gstin} onChange={(event) => updateBuyerGstin(event.target.value)} placeholder="Buyer GSTIN" readOnly={selectedCustomerId !== 'new'} /></label>
            <label className="bill-address">Address<textarea value={buyer.address} onChange={(event) => setBuyer((current) => ({ ...current, address: event.target.value }))} readOnly={selectedCustomerId !== 'new'} /></label>
          </>}
        </div>
      </article>

      <article className="panel bill-items-panel">
        <div className="bill-items-options">
          <label className="bill-gst-check"><input type="checkbox" checked={gstEnabled} onChange={(event) => setGstEnabled(event.target.checked)} /> Apply GST for this invoice (uncheck for non-GST bill)</label>
          <label>Place of Supply / விற்பனை இடம்{placeOfSupply && gstEnabled ? ` (${supplyType === 'inter' ? 'IGST' : 'CGST + SGST'})` : ''}<select value={placeOfSupply} onChange={(event) => setPlaceOfSupply(event.target.value)}><option value="">Select state</option>{stateOptions.map(([code, name]) => <option key={code} value={code}>{code} - {name}</option>)}</select></label>
        </div>

        <div className="bill-line-grid">
          <div className="bill-line-row">
            <label>Product<select value={draftLine.productId} onChange={(event) => updateDraftLine('productId', event.target.value)}><option value="">Select product</option>{products.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.salePrice ? ` - ${formatBillCurrency(entry.salePrice)} (Stock ${entry.stock || 0})` : ''}</option>)}</select></label>
            <label>Qty<input type="number" min="1" value={draftLine.quantity} onChange={(event) => updateDraftLine('quantity', event.target.value)} /></label>
            <label>Discount ₹<input type="number" min="0" step="0.01" value={draftLine.discount} onChange={(event) => updateDraftLine('discount', event.target.value)} /></label>
            <button type="button" className="bill-add-item" onClick={addLine} disabled={!draftLine.productId || Number(draftLine.quantity) <= 0}>Add Item</button>
          </div>
        </div>

        <div className="tablewrap bill-items-table">
          <table>
            <thead><tr><th>Product</th><th>HSN Code</th><th>Qty</th><th>Rate</th><th>Discount</th><th>GST</th><th>Total</th><th>Actions</th></tr></thead>
            <tbody>
              {lines.map((line) => {
                const product = products.find((entry) => entry.id === line.productId)
                if (!product) return null
                const gross = Number(line.quantity || 0) * Number(product.salePrice || 0)
                const taxable = Math.max(0, gross - Number(line.discount || 0))
                const gst = gstEnabled ? Number(product.gst || 0) : 0
                const tax = taxable * gst / 100
                return <tr key={line.id}><td>{product.name}</td><td>{product.hsn || '-'}</td><td>{line.quantity}</td><td>{formatBillCurrency(product.salePrice)}</td><td>{formatBillCurrency(line.discount)}</td><td>{gst}%</td><td>{formatBillCurrency(taxable + tax)}</td><td><button type="button" className="bill-remove-item" onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))}>Remove</button></td></tr>
              })}
              {lines.length === 0 && <tr><td colSpan="8" className="empty-state">No items added yet</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="bill-totals">
          <div><span>Subtotal</span><strong>{formatBillCurrency(totals.subtotal)}</strong></div>
          <div><span>Discount</span><strong>{formatBillCurrency(totals.discount)}</strong></div>
          {gstEnabled && supplyType === 'inter'
            ? <div><span>IGST</span><strong>{formatBillCurrency(totals.igst)}</strong></div>
            : gstEnabled
              ? <><div><span>CGST</span><strong>{formatBillCurrency(totals.cgst)}</strong></div><div><span>SGST</span><strong>{formatBillCurrency(totals.sgst)}</strong></div></>
              : null}
          <div className="bill-grand"><span>Grand Total</span><strong>{formatBillCurrency(totals.total)}</strong></div>
        </div>
        {error && <p className="supplier-error" role="alert">{error}</p>}
        <button type="button" className="generate-bill" onClick={generateBill}>Generate Bill &amp; Payment QR</button>
      </article>

      {generatedBill && (
        <article className="panel generated-bill-panel">
          <div className="generated-bill-heading">
            <div><strong>Bill {generatedBill.number} - Payment</strong><span>Amount payable: {formatBillCurrency(generatedBill.grandTotal)}</span></div>
          </div>
          <div className="generated-bill-content">
            <div className="generated-bill-qr">
              {qrDataUrl ? <img src={qrDataUrl} alt={`Payment QR for bill ${generatedBill.number}`} /> : <div className="qr-placeholder">QR</div>}
              <span>UPI ID: {import.meta.env.VITE_UPI_ID || companyDetails.upiId || 'Set UPI ID in Company Settings'}</span>
            </div>
            <div className="generated-bill-actions">
              <button type="button" className="bill-action-print" onClick={() => printBill(generatedBill)}>Print A4 Bill</button>
              <button type="button" className="bill-action-whatsapp" onClick={() => sendBillWhatsApp(generatedBill)}>WhatsApp Bill</button>
              <button type="button" className="bill-action-email" onClick={() => sendBillEmail(generatedBill)}>Email Bill</button>
              {error && <p className="bill-delivery-error" role="alert">{error}</p>}
              {deliveryMessage && <p className="bill-delivery-message" role="status">{deliveryMessage}</p>}
              <p>WhatsApp opens a prefilled message. Email delivery requires the invoice email API configuration.</p>
            </div>
          </div>
        </article>
      )}

      {preview && (
        <div className="modal-backdrop bill-preview-backdrop" role="presentation">
          <section className="bill-preview-modal" role="dialog" aria-modal="true" aria-label="Generated bill preview">
            <div className="invoice-preview-toolbar no-print">
              <button type="button" onClick={() => setPreview(null)}>Close</button>
              <button type="button" className="primary-button" onClick={printPreview}>Print / Save PDF</button>
            </div>
            <BillDocument invoice={preview} companyDetails={companyDetails} qrDataUrl={qrDataUrl} />
          </section>
        </div>
      )}
    </>
  )
}

function getInvoiceDateInputValue(invoice) {
  const dateText = String(invoice.date || '')
  const dayFirst = dateText.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (dayFirst) return `${dayFirst[3]}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}`

  const yearFirst = dateText.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/)
  if (yearFirst) return `${yearFirst[1]}-${yearFirst[2].padStart(2, '0')}-${yearFirst[3].padStart(2, '0')}`

  const parsed = new Date(invoice.createdAt || dateText)
  if (Number.isNaN(parsed.getTime())) return ''
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`
}

function formatInvoiceDate(dateValue) {
  const [year, month, day] = dateValue.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-IN')
}

function BillHistory() {
  const [invoices, setInvoices] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-invoices') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [customers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-customers') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [products, setProducts] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-products') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })
  const [companyDetails] = useState(() => {
    try {
      return { ...companyDefaults, ...JSON.parse(localStorage.getItem('ske-company-settings') || '{}') }
    } catch {
      return companyDefaults
    }
  })
  const [selectedCustomerKey, setSelectedCustomerKey] = useState('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [previewInvoice, setPreviewInvoice] = useState(null)
  const [qrInvoice, setQrInvoice] = useState(null)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [qrError, setQrError] = useState('')
  const [editingInvoice, setEditingInvoice] = useState(null)
  const [editForm, setEditForm] = useState(null)
  const [editError, setEditError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [paymentInvoiceKey, setPaymentInvoiceKey] = useState('')
  const [paymentForm, setPaymentForm] = useState(null)
  const [paymentError, setPaymentError] = useState('')

  useEffect(() => {
    localStorage.setItem('ske-invoices', JSON.stringify(invoices))
  }, [invoices])

  useEffect(() => {
    localStorage.setItem('ske-products', JSON.stringify(products))
  }, [products])

  useEffect(() => {
    const invoice = qrInvoice || previewInvoice
    if (!invoice) return

    const upiId = import.meta.env.VITE_UPI_ID || companyDetails.upiId
    if (!upiId) return
    const uri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(companyDetails.name)}&am=${getInvoiceBalance(invoice).toFixed(2)}&cu=INR`
    let cancelled = false
    QRCode.toDataURL(uri, { width: 240, margin: 1 })
      .then((dataUrl) => {
        if (!cancelled) {
          setQrDataUrl(dataUrl)
          setQrError('')
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl('')
          setQrError('Unable to generate payment QR.')
        }
      })
    return () => { cancelled = true }
  }, [companyDetails.name, companyDetails.upiId, previewInvoice, qrInvoice])

  const customerOptionMap = new Map()
  function registerCustomer(customer) {
    const name = String(customer?.name || '').trim()
    const identifiers = [customer?.id, customer?.customerId, customer?.customerCode]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
    if (!name && identifiers.length === 0) return

    const key = identifiers.length
      ? `id:${identifiers[0].toLowerCase()}`
      : `name:${name.toLowerCase()}`
    const option = customerOptionMap.get(key) || { key, name, ids: [], names: [] }
    identifiers.forEach((identifier) => {
      const normalizedId = identifier.toLowerCase()
      if (!option.ids.includes(normalizedId)) option.ids.push(normalizedId)
    })
    if (name && !option.names.includes(name.toLowerCase())) option.names.push(name.toLowerCase())
    if (!option.name && name) option.name = name
    if (!option.displayId && identifiers.length) option.displayId = identifiers[identifiers.length - 1]
    customerOptionMap.set(key, option)
  }
  customers.forEach(registerCustomer)
  invoices.forEach((invoice) => registerCustomer(invoice.customer || {
    name: invoice.customerName,
    id: invoice.customerId,
  }))
  const customerOptions = [...customerOptionMap.values()].sort((first, second) =>
    first.name.localeCompare(second.name),
  )
  const selectedCustomer = customerOptions.find((customer) => customer.key === selectedCustomerKey)
  const invalidDateRange = Boolean(fromDate && toDate && fromDate > toDate)
  const filteredInvoices = invalidDateRange ? [] : invoices.filter((invoice) => {
    const customer = invoice.customer || { name: invoice.customerName, id: invoice.customerId }
    const invoiceIds = [customer.id, customer.customerId, customer.customerCode, invoice.customerId]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean)
    const invoiceName = String(customer.name || invoice.customerName || '').trim().toLowerCase()
    const matchesCustomer = selectedCustomerKey === 'all' || Boolean(selectedCustomer && (
      invoiceIds.some((identifier) => selectedCustomer.ids.includes(identifier)) ||
      (invoiceIds.length === 0 && selectedCustomer.names.includes(invoiceName))
    ))
    if (!matchesCustomer) return false

    const invoiceDate = getInvoiceDateInputValue(invoice)
    if ((fromDate || toDate) && !invoiceDate) return false
    return (!fromDate || invoiceDate >= fromDate) && (!toDate || invoiceDate <= toDate)
  })
  const paymentInvoice = paymentInvoiceKey
    ? invoices.find((invoice) => (invoice.id || invoice.number) === paymentInvoiceKey)
    : null
  const filteredOutstanding = roundMoney(filteredInvoices.reduce((total, invoice) => total + getInvoiceBalance(invoice), 0))
  const filteredTotal = filteredInvoices.reduce((total, invoice) => total + Number(invoice.grandTotal || 0), 0)

  function printBill(invoice) {
    setQrDataUrl('')
    setQrError('')
    setQrInvoice(null)
    setPreviewInvoice(invoice)
    window.setTimeout(() => window.print(), 150)
  }

  function openPaymentQr(invoice) {
    setQrDataUrl('')
    setQrError(import.meta.env.VITE_UPI_ID || companyDetails.upiId
      ? ''
      : 'Set UPI ID in Company Settings to generate payment QR.')
    setPreviewInvoice(null)
    setQrInvoice(invoice)
  }

  async function removeBill(invoice) {
    if (!window.confirm(`Remove bill ${invoice.number}? Sold quantities will be restored to inventory. The bill number will not be used again.`)) return
    setHistoryError('')
    setInvoices((current) => current.filter((entry) => (entry.id || entry.number) !== (invoice.id || invoice.number)))
    const restoredQuantities = getBillStockRestoration([invoice])
    const restoredProducts = addRestoredStock(products, restoredQuantities)
    setProducts(restoredProducts)

    const syncErrors = []
    try {
      await syncProductStockToFirestore(restoredProducts, restoredQuantities)
    } catch {
      syncErrors.push('Firestore inventory could not be synchronized.')
    }
    if (isFirebaseConfigured && db && invoice.id && !invoice.id.startsWith('invoice-') && !invoice.id.startsWith('local-')) {
      try {
        await deleteDoc(doc(db, 'invoices', invoice.id))
      } catch {
        syncErrors.push('The invoice could not be deleted from Firestore.')
      }
    }
    if (syncErrors.length) setHistoryError(`Bill and inventory were updated locally, but ${syncErrors.join(' ')}`)
  }

  function openEdit(invoice) {
    setEditingInvoice(invoice)
    setEditForm({
      name: invoice.customer?.name || '',
      mobile: invoice.customer?.mobile || invoice.customer?.phone || '',
      email: invoice.customer?.email || '',
      gst: invoice.customer?.gst || invoice.customer?.gstin || '',
      address: invoice.customer?.address || '',
      date: getInvoiceDateInputValue(invoice),
    })
    setEditError('')
  }

  function openPayments(invoice) {
    setPaymentInvoiceKey(invoice.id || invoice.number)
    setPaymentForm({ amount: String(getInvoiceBalance(invoice)), date: getLocalDateInputValue(), mode: 'Cash', reference: '' })
    setPaymentError('')
  }

  async function savePayments(payments) {
    const updated = withInvoicePayments(paymentInvoice, payments)
    setInvoices((current) => current.map((invoice) =>
      (invoice.id || invoice.number) === paymentInvoiceKey ? updated : invoice,
    ))
    setPaymentForm((current) => ({ ...current, amount: String(getInvoiceBalance(updated)), reference: '' }))
    setPaymentError('')
    if (isFirebaseConfigured && db && updated.id && !updated.id.startsWith('invoice-') && !updated.id.startsWith('local-')) {
      try {
        await updateDoc(doc(db, 'invoices', updated.id), { payments, status: updated.status })
      } catch {
        setPaymentError('Payment saved locally. Could not update Firestore.')
      }
    }
  }

  function recordPayment(event) {
    event.preventDefault()
    const amount = roundMoney(paymentForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setPaymentError('Enter a payment amount greater than zero.')
      return
    }
    if (amount > getInvoiceBalance(paymentInvoice)) {
      setPaymentError(`Payment cannot exceed the bill balance of ${formatBillCurrency(getInvoiceBalance(paymentInvoice))}.`)
      return
    }
    if (!paymentForm.date) {
      setPaymentError('Select a payment date.')
      return
    }
    savePayments([...(paymentInvoice.payments || []), {
      id: `payment-${Date.now()}`,
      amount,
      date: paymentForm.date,
      mode: paymentForm.mode,
      reference: paymentForm.reference.trim(),
      createdAt: new Date().toISOString(),
    }])
  }

  function removePayment(payment) {
    if (!window.confirm(`Remove this payment of ${formatBillCurrency(payment.amount)}?`)) return
    savePayments(paymentInvoice.payments.filter((entry) => entry.id !== payment.id))
  }

  function saveEdit(event) {
    event.preventDefault()
    if (!editForm.name.trim() || !editForm.date) {
      setEditError('Customer name and bill date are required.')
      return
    }
    const numberYear = String(editingInvoice.number || '').match(/^(?:SKE|BOS)-(\d{2}-\d{2})-\d+$/)?.[1]
    if (numberYear && getFinancialYear(new Date(`${editForm.date}T00:00:00`)) !== numberYear) {
      setEditError(`Bill ${editingInvoice.number} belongs to financial year ${numberYear}. Choose a date in that year.`)
      return
    }

    const editedCustomer = {
      ...editingInvoice.customer,
      name: editForm.name.trim(),
      mobile: editForm.mobile.trim(),
      phone: editForm.mobile.trim(),
      email: editForm.email.trim(),
      gst: editForm.gst.trim().toUpperCase(),
      address: editForm.address.trim(),
    }
    setInvoices((current) => current.map((invoice) =>
      (invoice.id || invoice.number) === (editingInvoice.id || editingInvoice.number)
        ? { ...invoice, date: formatInvoiceDate(editForm.date), customer: editedCustomer }
        : invoice,
    ))
    setEditingInvoice(null)
    setEditForm(null)
  }

  return (
    <div className="bill-history-module">
      <article className="panel bill-history-panel">
        <div className="bill-history-toolbar">
          <label>Customer (name / ID)
            <select value={selectedCustomerKey} onChange={(event) => setSelectedCustomerKey(event.target.value)}>
              <option value="all">All customers</option>
              {customerOptions.map((customer) => (
                <option key={customer.key} value={customer.key}>
                  {customer.name || 'Customer'}{customer.displayId ? ` — ${customer.displayId}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label>From date<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
          <label>To date<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
          <button type="button" className="bill-history-all-dates" onClick={() => {
            setSelectedCustomerKey('all')
            setFromDate('')
            setToDate('')
          }}>Clear filters</button>
        </div>
        {invalidDateRange && <p className="inventory-error" role="alert">The From date must be on or before the To date.</p>}
        <p className="bill-history-summary" role="status">
          {filteredInvoices.length} bill{filteredInvoices.length === 1 ? '' : 's'} found
          {selectedCustomer ? ` for ${selectedCustomer.name || selectedCustomer.displayId}` : ''}
          {fromDate || toDate ? ` between ${fromDate || 'any date'} and ${toDate || 'any date'}` : ''}
          {` - Total ${formatBillCurrency(filteredTotal)} - Outstanding ${formatBillCurrency(filteredOutstanding)}`}
        </p>
        {historyError && <p className="inventory-error" role="alert">{historyError}</p>}
        <div className="table-wrap">
          <table className="bill-history-table">
            <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Mobile</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {filteredInvoices.map((invoice) => (
                <tr key={invoice.id || invoice.number}>
                  <td>{invoice.number}</td>
                  <td>{invoice.date || '-'}</td>
                  <td>{invoice.customer?.name || '-'}</td>
                  <td>{invoice.customer?.mobile || invoice.customer?.phone || '-'}</td>
                  <td>{formatBillCurrency(invoice.grandTotal)}</td>
                  <td>{formatBillCurrency(getInvoiceBalance(invoice))}</td>
                  <td><span className={invoice.status === 'Paid' ? 'status paid' : 'status pending'}>{invoice.status || 'Pending'}</span></td>
                  <td>
                    <div className="bill-history-actions">
                      <button type="button" onClick={() => printBill(invoice)}>Print</button>
                      <button type="button" onClick={() => openEdit(invoice)}>Edit</button>
                      <button type="button" onClick={() => openPayments(invoice)}>Payments</button>
                      <button type="button" disabled={getInvoiceBalance(invoice) === 0} onClick={() => openPaymentQr(invoice)}>Payment QR</button>
                      <button type="button" className="remove" onClick={() => removeBill(invoice)}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredInvoices.length === 0 && <tr><td colSpan="8" className="empty-state">{invoices.length === 0 ? 'No bills recorded yet' : 'No bills match the selected customer and date range'}</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="bill-history-note">Edit and Remove are available to the administrator. Removing a bill restores its sold quantities to inventory.</p>
      </article>

      {previewInvoice && (
        <div className="modal-backdrop bill-preview-backdrop" role="presentation">
          <section className="bill-preview-modal" role="dialog" aria-modal="true" aria-label="Bill preview">
            <div className="invoice-preview-toolbar no-print">
              <button type="button" onClick={() => { setPreviewInvoice(null); setQrDataUrl(''); setQrError('') }}>Close</button>
              <button type="button" className="primary-button" onClick={() => window.print()}>Print / Save PDF</button>
            </div>
            <BillDocument invoice={previewInvoice} companyDetails={companyDetails} qrDataUrl={qrDataUrl} />
          </section>
        </div>
      )}

      {qrInvoice && (
        <div className="modal-backdrop" role="presentation">
          <section className="bill-history-qr-modal" role="dialog" aria-modal="true" aria-labelledby="bill-history-qr-title">
            <div className="modal-heading">
              <div><span>{qrInvoice.number}</span><h2 id="bill-history-qr-title">Payment QR</h2></div>
              <button type="button" onClick={() => setQrInvoice(null)} aria-label="Close">×</button>
            </div>
            <div className="bill-history-qr-content">
              {qrDataUrl ? <img src={qrDataUrl} alt={`Payment QR for ${qrInvoice.number}`} /> : <p>{qrError || 'Generating payment QR...'}</p>}
              <strong>Amount: {formatBillCurrency(getInvoiceBalance(qrInvoice))}</strong>
              <span>UPI ID: {import.meta.env.VITE_UPI_ID || companyDetails.upiId}</span>
            </div>
          </section>
        </div>
      )}

      {paymentInvoice && paymentForm && (
        <div className="modal-backdrop" role="presentation">
          <section className="product-modal bill-payment-modal" role="dialog" aria-modal="true" aria-labelledby="bill-payment-title">
            <div className="modal-heading">
              <div><span>{paymentInvoice.number} - {paymentInvoice.customer?.name}</span><h2 id="bill-payment-title">Customer Payments</h2></div>
              <button type="button" onClick={() => setPaymentInvoiceKey('')} aria-label="Close">×</button>
            </div>
            <form onSubmit={recordPayment}>
              <p className="bill-payment-summary">
                Total {formatBillCurrency(paymentInvoice.grandTotal)} | Paid {formatBillCurrency(getInvoicePaid(paymentInvoice))} | <strong>Balance {formatBillCurrency(getInvoiceBalance(paymentInvoice))}</strong>
              </p>
              {(paymentInvoice.payments || []).map((payment) => (
                <p key={payment.id} className="bill-payment-entry">
                  <span>{formatInvoiceDate(payment.date)} - {payment.mode}{payment.reference ? ` (${payment.reference})` : ''} - {formatBillCurrency(payment.amount)}</span>
                  <button type="button" onClick={() => removePayment(payment)}>Remove</button>
                </p>
              ))}
              {getInvoiceBalance(paymentInvoice) > 0 && <div className="form-grid">
                <label>Amount ₹<input type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} required /></label>
                <label>Payment Date<input type="date" value={paymentForm.date} onChange={(event) => setPaymentForm((current) => ({ ...current, date: event.target.value }))} required /></label>
                <label>Mode<select value={paymentForm.mode} onChange={(event) => setPaymentForm((current) => ({ ...current, mode: event.target.value }))}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label>
                <label>Reference<input value={paymentForm.reference} onChange={(event) => setPaymentForm((current) => ({ ...current, reference: event.target.value }))} placeholder="UPI / cheque number" /></label>
              </div>}
              {paymentError && <p className="form-error" role="alert">{paymentError}</p>}
              <div className="modal-actions">
                <button type="button" onClick={() => setPaymentInvoiceKey('')}>Close</button>
                {getInvoiceBalance(paymentInvoice) > 0 && <button type="submit" className="primary-button">Record Payment</button>}
              </div>
            </form>
          </section>
        </div>
      )}

      {editingInvoice && editForm && (
        <div className="modal-backdrop" role="presentation">
          <section className="product-modal bill-history-edit-modal" role="dialog" aria-modal="true" aria-labelledby="bill-history-edit-title">
            <div className="modal-heading">
              <div><span>{editingInvoice.number}</span><h2 id="bill-history-edit-title">Edit Bill Details</h2></div>
              <button type="button" onClick={() => { setEditingInvoice(null); setEditForm(null) }} aria-label="Close">×</button>
            </div>
            <form onSubmit={saveEdit}>
              <div className="form-grid">
                <label>Customer Name<input value={editForm.name} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} required /></label>
                <label>Mobile<input value={editForm.mobile} onChange={(event) => setEditForm((current) => ({ ...current, mobile: event.target.value }))} /></label>
                <label>Email<input type="email" value={editForm.email} onChange={(event) => setEditForm((current) => ({ ...current, email: event.target.value }))} /></label>
                <label>Buyer GSTIN<input value={editForm.gst} onChange={(event) => setEditForm((current) => ({ ...current, gst: event.target.value }))} /></label>
                <label>Bill Date<input type="date" value={editForm.date} onChange={(event) => setEditForm((current) => ({ ...current, date: event.target.value }))} required /></label>
                <label>Address<input value={editForm.address} onChange={(event) => setEditForm((current) => ({ ...current, address: event.target.value }))} /></label>
              </div>
              {editError && <p className="form-error" role="alert">{editError}</p>}
              <p className="bill-edit-note">Item quantities and invoice totals are unchanged.</p>
              <div className="modal-actions">
                <button type="button" onClick={() => { setEditingInvoice(null); setEditForm(null) }}>Cancel</button>
                <button type="submit" className="primary-button">Save Changes</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

function OfflineUserManagement({ session }) {
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    window.offlineAuth.listUsers(session.sessionId)
      .then((result) => {
        if (active) setUsers(result)
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Could not load user accounts.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [session.sessionId])

  async function addUser(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const username = String(fields.get('username') || '').trim()
    const password = String(fields.get('password') || '')
    const confirmPassword = String(fields.get('confirmPassword') || '')
    setError('')
    setMessage('')

    if (password !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }

    setSaving(true)
    try {
      const result = await window.offlineAuth.createUser({
        sessionId: session.sessionId,
        username,
        password,
      })
      if (!result.success) {
        setError(result.message || 'Could not create the user account.')
        return
      }
      form.reset()
      setUsers(await window.offlineAuth.listUsers(session.sessionId))
      setMessage(`User "${username}" was created.`)
    } catch (saveError) {
      setError(saveError.message || 'Could not create the user account.')
    } finally {
      setSaving(false)
    }
  }

  async function removeUser(username) {
    if (!window.confirm(`Remove the user account "${username}"?`)) return
    setError('')
    setMessage('')
    setSaving(true)
    try {
      const result = await window.offlineAuth.removeUser({ sessionId: session.sessionId, username })
      if (!result.success) {
        setError(result.message || 'Could not remove the user account.')
        return
      }
      setUsers(await window.offlineAuth.listUsers(session.sessionId))
      setMessage(`User "${username}" was removed.`)
    } catch (removeError) {
      setError(removeError.message || 'Could not remove the user account.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <article className="panel inventory-panel offline-user-form">
        <div className="settings-heading">
          <div><h2>Create a user account</h2><p>User accounts can open New Bill, Customers, Purchases, and Suppliers only.</p></div>
        </div>
        <form className="form-grid" onSubmit={addUser}>
          <label>Username<input name="username" type="text" autoComplete="username" maxLength="80" required /></label>
          <label>Password<input name="password" type="password" autoComplete="new-password" minLength="8" maxLength="1024" required /></label>
          <label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" minLength="8" maxLength="1024" required /></label>
          <div className="user-form-action"><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Please wait...' : 'Create User'}</button></div>
        </form>
        {message && <p className="form-success" role="status">{message}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </article>

      <article className="panel inventory-panel">
        <div className="settings-heading"><div><h2>Accounts</h2><p>Passwords are stored as salted hashes on this computer.</p></div></div>
        <div className="table-wrap">
          <table className="inventory-table">
            <thead><tr><th>Username</th><th>Role</th><th>Access</th><th></th></tr></thead>
            <tbody>
              {users.map((account) => (
                <tr key={account.username}>
                  <td><strong>{account.username}</strong></td>
                  <td>{account.role === 'admin' ? 'Administrator' : 'User'}</td>
                  <td>{account.role === 'admin' ? 'All modules' : 'New Bill, Customers, Purchases, Suppliers'}</td>
                  <td>{account.role === 'user' && <button type="button" className="secondary-button" onClick={() => removeUser(account.username)} disabled={saving}>Remove</button>}</td>
                </tr>
              ))}
              {loading && <tr><td colSpan="4" className="empty-state">Loading accounts...</td></tr>}
              {!loading && users.length === 0 && <tr><td colSpan="4" className="empty-state">No accounts found</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </>
  )
}

function Login({ onLogin }) {
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const offlineAuth = window.offlineAuth
  const [accountConfigured, setAccountConfigured] = useState(offlineAuth || isOfflineDesktopBuild ? null : true)

  useEffect(() => {
    if (!offlineAuth) return
    offlineAuth.getAccountState()
      .then(({ configured }) => setAccountConfigured(configured))
      .catch((stateError) => setError(stateError.message || 'Could not access the local administrator account.'))
  }, [offlineAuth])

  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') || '').trim()
    const password = String(form.get('password') || '')
    if (!username || !password) {
      setError('Please enter your username and password.')
      return
    }
    setError('')

    if (offlineAuth) {
      if (accountConfigured === false && password.length < 8) {
        setError('Choose a password with at least 8 characters.')
        return
      }

      setLoading(true)
      try {
        if (accountConfigured === false) {
          const result = await offlineAuth.setup({ username, password })
          if (!result.success) {
            setError(result.message)
            return
          }
          setAccountConfigured(true)
          onLogin(result.session)
          return
        }

        const result = await offlineAuth.login({ username, password })
        if (result.success) onLogin(result.session)
        else setError('Invalid username or password.')
      } catch (loginError) {
        setError(loginError.message || 'Could not access local login.')
      } finally {
        setLoading(false)
      }
      return
    }

    if (!isFirebaseConfigured) {
      onLogin()
      return
    }

    setLoading(true)
    try {
      const email = username.includes('@') ? username : `${username}@shreekrishna.local`
      await setPersistence(auth, browserLocalPersistence)
      await signInWithEmailAndPassword(auth, email, password)
    } catch (loginError) {
      setError(loginError.code === 'auth/invalid-credential'
        ? 'Invalid username or password.'
        : 'Unable to sign in. Check Firebase Authentication configuration.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <CompanyLogo />
        <div>
          <p className="brand-name">SHREE KRISHNA</p>
          <p className="brand-type">ENTERPRISE</p>
        </div>
      </section>

      <section className="login-card" aria-labelledby="login-title">
        <div className="login-heading">
          <span className="eyebrow">{accountConfigured === false ? 'First-time setup' : 'Welcome back'}</span>
          <h1 id="login-title">{accountConfigured === false ? 'Create administrator account' : 'Sign in to your account'}</h1>
        </div>

        {isOfflineDesktopBuild && !offlineAuth ? (
          <p className="form-error" role="alert">Local authentication could not start. Restart or reinstall the desktop app.</p>
        ) : offlineAuth && accountConfigured === null ? (
          <p className="login-help" role="status">{error || 'Checking local account setup...'}</p>
        ) : (
          <>
            <form onSubmit={submit} noValidate>
              <label htmlFor="username">Username</label>
              <div className="input-wrap">
                <Icon name="user" size={18} />
                <input id="username" name="username" type="text" placeholder="Enter username" autoComplete="username" required />
              </div>

              <div className="password-label">
                <label htmlFor="password">Password</label>
                <button type="button" onClick={() => setShowPassword((value) => !value)}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              <div className="input-wrap">
                <Icon name="settings" size={18} />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder={accountConfigured === false ? 'Create a password (8+ characters)' : 'Enter password'}
                  autoComplete={accountConfigured === false ? 'new-password' : 'current-password'}
                  required
                />
              </div>

              {error && <p className="form-error" role="alert">{error}</p>}

              <button className="login-button" type="submit" disabled={loading}>
                {loading ? 'Please wait...' : accountConfigured === false ? 'Create administrator account' : 'Sign in'}
              </button>
            </form>
            {offlineAuth
              ? <p className="login-help">Offline password recovery is disabled. Keep your password safe; contact support if it is lost.</p>
              : <p className="login-help">Need help? <button type="button">Contact administrator</button></p>}
          </>
        )}
      </section>

      <p className="login-footer">Secure access for authorized personnel</p>
    </main>
  )
}

function openInvoiceFolderDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('This browser cannot remember the selected folder.'))
      return
    }

    const request = window.indexedDB.open('ske-invoice-export-folders', 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('folders')) request.result.createObjectStore('folders')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open folder settings.'))
  })
}

async function loadSavedInvoiceFolder() {
  const database = await openInvoiceFolderDatabase()
  return new Promise((resolve, reject) => {
    const request = database.transaction('folders', 'readonly').objectStore('folders').get('daily-invoices')
    request.onsuccess = () => {
      database.close()
      resolve(request.result || null)
    }
    request.onerror = () => {
      database.close()
      reject(request.error || new Error('Could not read the saved folder.'))
    }
  })
}

async function saveInvoiceFolderHandle(handle) {
  const database = await openInvoiceFolderDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('folders', 'readwrite')
    transaction.objectStore('folders').put(handle, 'daily-invoices')
    transaction.oncomplete = () => {
      database.close()
      resolve()
    }
    transaction.onerror = () => {
      database.close()
      reject(transaction.error || new Error('Could not remember the selected folder.'))
    }
  })
}

async function chooseInvoiceFolder(savedHandle) {
  if (typeof window.showDirectoryPicker !== 'function') {
    throw new Error('Folder saving is not supported here. Open the app in Edge or Chrome from localhost or HTTPS.')
  }

  if (savedHandle) {
    let permission = await savedHandle.queryPermission({ mode: 'readwrite' })
    if (permission === 'prompt') permission = await savedHandle.requestPermission({ mode: 'readwrite' })
    if (permission === 'granted') return savedHandle
    throw new Error('Permission to use the saved folder was denied. Click Change save folder to choose another location.')
  }

  const handle = await window.showDirectoryPicker({ id: 'ske-daily-invoices', mode: 'readwrite' })
  await saveInvoiceFolderHandle(handle)
  return handle
}

async function createInvoicePdfBlob(invoice, companyDetails) {
  const { default: html2pdf } = await import('html2pdf.js')
  const upiId = import.meta.env.VITE_UPI_ID || companyDetails.upiId
  const qrUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(companyDetails.name)}&am=${getInvoiceBalance(invoice).toFixed(2)}&cu=INR`
  const qrDataUrl = upiId ? await QRCode.toDataURL(qrUri, { width: 240, margin: 1 }) : ''
  const container = document.createElement('div')
  container.className = 'bill-pdf-render-root'
  document.body.appendChild(container)
  const root = createRoot(container)
  root.render(<BillDocument invoice={invoice} companyDetails={companyDetails} qrDataUrl={qrDataUrl} />)

  try {
    await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)))
    await Promise.all([...container.querySelectorAll('img')].map((image) => image.decode()))
    const bill = container.querySelector('.simple-bill-preview')
    if (!bill) throw new Error('The bill layout could not be prepared for PDF export.')
    return await html2pdf().set({
      margin: 0,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(bill).outputPdf('blob')
  } finally {
    root.unmount()
    container.remove()
  }
}

function safeInvoiceFilename(invoiceNumber) {
  const safeName = [...String(invoiceNumber || 'invoice').replace(/[<>:"/\\|?*]/g, '_')]
    .map((character) => character.charCodeAt(0) < 32 ? '_' : character)
    .join('')
    .trim()
  return `${safeName || 'invoice'}.pdf`
}

function DashboardOverview({ onNavigate }) {
  const today = getLocalDateInputValue()
  const reportRef = useRef(null)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [savedInvoiceFolder, setSavedInvoiceFolder] = useState(null)
  const [folderLoaded, setFolderLoaded] = useState(false)
  const [isExportingPdfs, setIsExportingPdfs] = useState(false)
  const [isSavingReport, setIsSavingReport] = useState(false)
  const [pdfExportStatus, setPdfExportStatus] = useState('')
  const [pdfExportError, setPdfExportError] = useState('')
  const [companyDetails] = useState(() => {
    try {
      return { ...companyDefaults, ...JSON.parse(localStorage.getItem('ske-company-settings') || '{}') }
    } catch {
      return companyDefaults
    }
  })

  useEffect(() => {
    if (window.offlineFiles) {
      window.offlineFiles.getInvoiceFolder()
        .then((folder) => setSavedInvoiceFolder({ name: folder }))
        .catch((folderError) => setPdfExportError(folderError.message || 'Could not load the bill folder.'))
        .finally(() => setFolderLoaded(true))
      return
    }
    loadSavedInvoiceFolder()
      .then(setSavedInvoiceFolder)
      .catch((folderError) => setPdfExportError(folderError.message || 'Could not load the saved invoice folder. You can choose a folder again.'))
      .finally(() => setFolderLoaded(true))
  }, [])

  const products = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-products') || 'null')
      return Array.isArray(saved) ? saved : initialProducts
    } catch {
      return initialProducts
    }
  })()
  const invoices = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-invoices') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })()
  const suppliers = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-suppliers') || 'null')
      return Array.isArray(saved) ? saved : initialSuppliers
    } catch {
      return initialSuppliers
    }
  })()
  const purchases = (() => {
    try { return JSON.parse(localStorage.getItem('ske-purchases-full') || localStorage.getItem('ske-purchases') || '[]') } catch { return [] }
  })()
  const supplierPayments = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ske-supplier-payment-records') || '[]')
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })()

  const stockUnits = products.reduce((sum, product) => sum + Number(product.stock || 0), 0)
  const stockValue = products.reduce((sum, product) => sum + Number(product.stock || 0) * Number(product.purchasePrice || 0), 0)
  const lowStock = products.filter((product) => Number(product.stock || 0) <= 20).length
  const payable = suppliers.reduce((total, supplier) => {
    const purchaseBalances = purchases
      .filter((purchase) => purchase.supplier?.id === supplier.id)
      .reduce((sum, purchase) => sum + purchaseBalance(purchase), 0)
    const generalPayments = supplierPayments
      .filter((payment) => payment.supplierId === supplier.id && !payment.againstPurchaseId)
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0)
    return total + Number(supplier.openingBalance || 0) + purchaseBalances - generalPayments
  }, 0)
  const monthInvoices = invoices.filter((invoice) => getInvoiceDateInputValue(invoice).slice(0, 7) === month)
  const monthSales = monthInvoices.reduce((sum, invoice) => sum + Number(invoice.grandTotal || 0), 0)
  const monthPurchaseRecords = purchases.filter((purchase) => getInvoiceDateInputValue(purchase).slice(0, 7) === month)
  const purchaseTotal = (purchase) => purchase.total !== undefined
    ? Number(purchase.total || 0)
    : Number(String(purchase.amount || '0').replace(/[^\d.-]/g, ''))
  const monthPurchases = monthPurchaseRecords.reduce((sum, purchase) => sum + purchaseTotal(purchase), 0)
  const monthlySupplierMap = new Map()
  monthPurchaseRecords.forEach((purchase) => {
    const key = purchase.supplier?.id || purchase.supplier?.name || 'unknown'
    const row = monthlySupplierMap.get(key) || {
      name: purchase.supplier?.name || 'Unknown supplier',
      gstin: purchase.supplier?.gstin || '—',
      invoices: 0,
      weight: 0,
      taxable: 0,
      gst: 0,
      total: 0,
      paid: 0,
      balance: 0,
    }
    const tax = getReportTax(purchase)
    row.invoices += 1
    row.weight += getPurchaseWeight(purchase)
    row.taxable += getReportTaxable(purchase)
    row.gst += tax.cgst + tax.sgst + tax.igst
    row.total += purchaseTotal(purchase)
    row.paid += Number(purchase.paid || 0)
    row.balance += Number(purchase.balance ?? Math.max(0, Number(purchase.total || 0) - Number(purchase.paid || 0)))
    monthlySupplierMap.set(key, row)
  })
  const monthlySupplierRows = [...monthlySupplierMap.entries()].map(([key, row]) => ({ key, ...row }))

  function dashboardReportCsv() {
    const rows = [
      ['Month', month],
      ['Sales', monthSales],
      ['Purchases', monthPurchases],
      ['Stock Units', stockUnits],
      ['Stock Value', stockValue],
    ]
    return `\uFEFF${rows.map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}`
  }

  async function exportCSV() {
    const csv = dashboardReportCsv()
    if (window.offlineFiles) {
      setPdfExportError('')
      setPdfExportStatus('')
      setIsSavingReport(true)
      try {
        const files = await saveDesktopReportFiles(`dashboard-${month}`, csv, reportRef.current)
        setPdfExportStatus(`Saved ${files.pdfFileName} and ${files.csvFileName} in the ${files.folderName} folder.`)
      } catch (exportError) {
        setPdfExportError(exportError.message || 'Could not save the report files.')
      } finally {
        setIsSavingReport(false)
      }
      return
    }
    downloadReportFile(`dashboard-${month}.csv`, csv, 'text/csv;charset=utf-8')
  }

  function printMonthlyReport() {
    const className = 'print-dashboard-monthly-report'
    const removePrintClass = () => document.body.classList.remove(className)
    window.addEventListener('afterprint', removePrintClass, { once: true })
    document.body.classList.add(className)
    window.setTimeout(() => window.print(), 100)
  }

  async function saveDailyBillsAndPrintReport() {
    setPdfExportError('')
    setPdfExportStatus('')
    setIsExportingPdfs(true)
    let savedCount = 0
    let folderName = ''
    try {
      if (monthInvoices.length) {
        const folderHandle = window.offlineFiles
          ? null
          : await chooseInvoiceFolder(savedInvoiceFolder)
        if (window.offlineFiles) {
          folderName = await window.offlineFiles.getInvoiceFolder()
          setSavedInvoiceFolder({ name: folderName })
        } else {
          folderName = folderHandle.name
          if (folderHandle !== savedInvoiceFolder) setSavedInvoiceFolder(folderHandle)
        }

        for (const [index, invoice] of monthInvoices.entries()) {
          const dateFolderName = getInvoiceDateInputValue(invoice)
          if (!dateFolderName) throw new Error(`Bill ${invoice.number || ''} does not have a valid date.`)
          setPdfExportStatus(`Saving bill ${index + 1} of ${monthInvoices.length}...`)
          const pdfBlob = await createInvoicePdfBlob(invoice, companyDetails)
          const fileName = safeInvoiceFilename(invoice.number)
          if (window.offlineFiles) {
            await window.offlineFiles.saveInvoicePdf({
              dateFolderName,
              fileName,
              pdf: await pdfBlob.arrayBuffer(),
            })
          } else {
            const dateFolder = await folderHandle.getDirectoryHandle(dateFolderName, { create: true })
            const fileHandle = await dateFolder.getFileHandle(fileName, { create: true })
            const writable = await fileHandle.createWritable()
            await writable.write(pdfBlob)
            await writable.close()
          }
          savedCount += 1
        }

        setPdfExportStatus(`Saved ${savedCount} bill PDF${savedCount === 1 ? '' : 's'} in date-wise folders under ${folderName}.`)
      } else {
        setPdfExportStatus(`No bills found for ${month}; opening the monthly report print dialog.`)
      }

      if (window.offlineFiles) {
        setPdfExportStatus('Saving the monthly report PDF and CSV...')
        const reportFiles = await saveDesktopReportFiles(`dashboard-${month}`, dashboardReportCsv(), reportRef.current)
        setPdfExportStatus(`Saved ${savedCount} bill PDF${savedCount === 1 ? '' : 's'} and ${reportFiles.pdfFileName} plus ${reportFiles.csvFileName} in the selected folders.`)
      }
      printMonthlyReport()
    } catch (exportError) {
      if (exportError.name === 'AbortError') {
        setPdfExportStatus('Folder selection cancelled; no PDFs were saved.')
      } else {
        if (savedCount) setPdfExportStatus(`Saved ${savedCount} bill PDF${savedCount === 1 ? '' : 's'} before the export stopped.`)
        setPdfExportError(exportError.message || 'Could not save the bill PDFs.')
      }
    } finally {
      setIsExportingPdfs(false)
    }
  }

  async function changeInvoiceFolder() {
    setPdfExportError('')
    try {
      if (typeof window.showDirectoryPicker !== 'function') {
        throw new Error('Folder selection is not supported here. Open the app in Edge or Chrome from localhost or HTTPS.')
      }
      const handle = await window.showDirectoryPicker({ id: 'ske-daily-invoices', mode: 'readwrite' })
      await saveInvoiceFolderHandle(handle)
      setSavedInvoiceFolder(handle)
      setPdfExportStatus(`Invoice PDFs will be saved under ${handle.name}.`)
    } catch (folderError) {
      if (folderError.name === 'AbortError') {
        setPdfExportStatus('Folder selection cancelled.')
      } else {
        setPdfExportError(folderError.message || 'Could not select the invoice folder.')
      }
    }
  }

  const kpis = [
    ['Products', products.length, 'Products'],
    ['Stock units', stockUnits, 'Products'],
    ['Stock value (at purchase price)', formatCurrency(stockValue), 'Products'],
    ['Low stock items', lowStock, 'Products'],
    ['Suppliers', suppliers.length, 'Suppliers'],
    ['Total purchases', formatCurrency(monthPurchases), 'Purchases'],
    ['Payable to suppliers', formatCurrency(payable), 'Supplier Payment'],
    ['Bills', invoices.length, 'Bill History'],
  ]

  return (
    <div className="reference-dashboard">
      <div className="reference-kpis">
        {kpis.map(([label, value, target]) => (
          <button type="button" className="reference-kpi" key={label} onClick={() => onNavigate(target)} aria-label={`${label}, open ${target}`}>
            <span>{label}</span><strong>{value}</strong>
          </button>
        ))}
      </div>

      <article className="panel quick-actions-panel">
        <h2>Quick actions</h2>
        <div className="quick-actions">
          <button type="button" onClick={() => onNavigate('Purchases')}>New Purchase</button>
          <button type="button" onClick={() => onNavigate('New Bill')}>Create Bill</button>
          <button type="button" onClick={() => onNavigate('Suppliers')}>Suppliers</button>
          <button type="button" onClick={() => onNavigate('Products')}>Inventory</button>
          <button type="button" onClick={() => onNavigate('GST & Stock Reports')}>Reports</button>
        </div>
      </article>

      <article ref={reportRef} className="panel monthly-report dashboard-monthly-report-print-target">
        <h2>Monthly Sales &amp; Purchase Report / மாதாந்திர விற்பனை &amp; கொள்முதல்</h2>
        <div className="monthly-controls">
          <div><label htmlFor="dashboard-month">Month</label><input id="dashboard-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div>
          <button type="button" className="green-action" onClick={exportCSV} disabled={isSavingReport || isExportingPdfs}>
            {isSavingReport ? 'Saving PDF + CSV...' : 'Export CSV'}
          </button>
          <button type="button" className="blue-action" onClick={saveDailyBillsAndPrintReport} disabled={!folderLoaded || isExportingPdfs}>
            {isExportingPdfs ? 'Saving PDFs...' : 'Print / Save as PDF'}
          </button>
          {!window.offlineFiles && <button type="button" className="change-folder-action" onClick={changeInvoiceFolder} disabled={!folderLoaded || isExportingPdfs}>Change save folder</button>}
          {savedInvoiceFolder && <span className="monthly-folder-name">Bills folder: {savedInvoiceFolder.name}</span>}
          {pdfExportStatus && <p className="monthly-export-status" role="status">{pdfExportStatus}</p>}
          {pdfExportError && <p className="monthly-export-error" role="alert">{pdfExportError}</p>}
        </div>

        <div className="monthly-kpis">
          <article><span>Sales (month)</span><strong>{formatCurrency(monthSales)}</strong></article>
          <article><span>Purchases (month)</span><strong>{formatCurrency(monthPurchases)}</strong></article>
          <article><span>Suppliers purchased from</span><strong>{monthlySupplierRows.length}</strong></article>
        </div>

        <h3>Supplier-wise Purchases</h3>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Supplier</th><th>GSTIN</th><th>Invoices</th><th>Total weight</th><th>Taxable</th><th>GST</th><th>Total</th><th>Paid</th><th>Balance</th></tr></thead>
            <tbody>
              {monthlySupplierRows.map((row) => (
                <tr key={row.key}><td>{row.name}</td><td>{row.gstin}</td><td>{row.invoices}</td><td>{row.weight.toFixed(2)} kg</td>
                  <td>{formatCurrency(row.taxable)}</td><td>{formatCurrency(row.gst)}</td><td>{formatCurrency(row.total)}</td>
                  <td>{formatCurrency(row.paid)}</td><td>{formatCurrency(row.balance)}</td></tr>
              ))}
              {monthlySupplierRows.length === 0 && <tr><td colSpan="9" className="empty-state">No purchases for this month</td></tr>}
            </tbody>
          </table>
        </div>

        <h3>Purchase Details</h3>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Date</th><th>Supplier</th><th>Supplier GSTIN</th><th>Invoice</th><th>Items (qty packing)</th><th>Total weight</th><th>Taxable</th><th>GST</th><th>Total</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>
              {monthPurchaseRecords.map((purchase) => {
                const tax = getReportTax(purchase)
                return <tr key={purchase.id || purchase.number}>
                  <td>{purchase.date || '-'}</td><td>{purchase.supplier?.name || '-'}</td><td>{purchase.supplier?.gstin || '—'}</td>
                  <td>{purchase.number || '-'}</td>
                  <td>{(purchase.items || []).map((item) => `${item.name} (${item.quantity}${item.packing ? ` ${item.packing}` : ''})`).join(', ') || '—'}</td>
                  <td>{getPurchaseWeight(purchase).toFixed(2)} kg</td><td>{formatCurrency(getReportTaxable(purchase))}</td>
                  <td>{formatCurrency(tax.cgst + tax.sgst + tax.igst)}</td><td>{formatCurrency(purchaseTotal(purchase))}</td>
                  <td>{formatCurrency(purchase.paid || 0)}</td><td>{purchase.status || 'Pending'}</td>
                </tr>
              })}
              {monthPurchaseRecords.length === 0 && <tr><td colSpan="11" className="empty-state">No purchases for this month</td></tr>}
            </tbody>
          </table>
        </div>

        <h3>Sales Details</h3>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Date</th><th>Invoice</th><th>Customer</th><th>Customer GSTIN</th><th>Taxable</th><th>GST</th><th>Total</th><th>Payment</th></tr></thead>
            <tbody>
              {monthInvoices.length ? monthInvoices.map((invoice) => (
                <tr key={invoice.id || invoice.number}><td>{invoice.date}</td><td>{invoice.number}</td><td>{invoice.customer?.name || '-'}</td><td>{invoice.customer?.gst || '-'}</td><td>{formatCurrency(invoice.subtotal)}</td><td>{formatCurrency(invoice.totalTax)}</td><td>{formatCurrency(invoice.grandTotal)}</td><td>{invoice.status || 'Pending'}</td></tr>
              )) : <tr><td colSpan="8" className="empty-state">No sales records for this month</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  )
}

function Dashboard({ onLogout, user, moduleSyncError, onDismissModuleSyncError }) {
  const userOnlySections = ['New Bill', 'Customers', 'Purchases', 'Suppliers']
  const isAdmin = user.role === 'admin'
  const [active, setActive] = useState(() => {
    try {
      const savedPage = localStorage.getItem('ske-active-page')
      if (applicationSections.includes(savedPage) && (isAdmin || userOnlySections.includes(savedPage))) return savedPage
      return isAdmin ? 'Dashboard' : 'New Bill'
    } catch {
      return isAdmin ? 'Dashboard' : 'New Bill'
    }
  })
  const [sidebarOpen, setSidebarOpen] = useState(false)

  function navigateTo(page) {
    if (!isAdmin && !userOnlySections.includes(page)) return
    setActive(page)
    localStorage.setItem('ske-active-page', page)
  }

  async function logout() {
    try {
      if (isFirebaseConfigured && auth) {
        await signOut(auth)
      }
      await onLogout()
    } catch (logoutError) {
      window.alert(logoutError.message || 'Could not safely log out. Please try again.')
    }
  }

  const visibleMenuItems = menuItems.filter(([, label]) =>
    isAdmin || userOnlySections.includes(label === 'Invoices' ? 'New Bill' : label),
  )
  const visibleSections = applicationSections.filter((label) =>
    !['Invoices', 'Payments', 'Reports'].includes(label) &&
    (isAdmin || userOnlySections.includes(label)),
  )

  return (
    <div className="dashboard">
      {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}
      <aside className={sidebarOpen ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-brand">
          <CompanyLogo small />
          <div>
            <p>SHREE KRISHNA</p>
            <span>ENTERPRISE</span>
          </div>
        </div>

        <nav aria-label="Main menu">
          <p className="nav-label">MAIN MENU</p>
          {visibleMenuItems.map(([icon, label]) => (
            <button
              key={label}
              type="button"
              className={active === label || (active === 'New Bill' && label === 'Invoices') ? 'nav-item active' : 'nav-item'}
              onClick={() => { navigateTo(label === 'Invoices' ? 'New Bill' : label); setSidebarOpen(false) }}
            >
              <Icon name={icon} size={19} />
              <span>{label === 'Invoices' && !isAdmin ? 'New Bill' : label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          {isAdmin && <button type="button" className={active === 'Settings' ? 'nav-item active' : 'nav-item'} onClick={() => navigateTo('Settings')}><Icon name="settings" size={19} /><span>Settings</span></button>}
          <button type="button" className="nav-item logout" onClick={logout}><Icon name="logout" size={19} /><span>Logout</span></button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <button type="button" className="menu-button" aria-label="Open menu" onClick={() => setSidebarOpen(true)}>
            <Icon name="menu" size={22} />
          </button>
          <div className="topbar-brand"><CompanyLogo small /><span>SHREE KRISHNA ENTERPRISE</span></div>
          <div className="search-box">
            <Icon name="search" size={18} />
            <input type="search" placeholder="Search anything..." aria-label="Search" />
            <kbd>Ctrl K</kbd>
          </div>
          <div className="topbar-actions">
            <div className="topbar-user"><span>{user.username} ({user.role === 'admin' ? 'ADMIN' : 'USER'})</span></div>
            <button type="button" className="topbar-logout" onClick={logout}>Logout</button>
          </div>
        </header>

        <nav className="application-tabs" aria-label="Application sections">
          {visibleSections.map((label) => (
            <button
              type="button"
              key={label}
              className={
                active === label ||
                (label === 'Bill History' && active === 'Invoices') ||
                (label === 'Products' && active === 'Products')
                  ? 'application-tab active'
                  : 'application-tab'
              }
              onClick={() => navigateTo(label)}
            >
              {label}
            </button>
          ))}
        </nav>

        <section className="content">
          {moduleSyncError && <p className="module-sync-error" role="alert">
            {moduleSyncError}
            <button type="button" onClick={onDismissModuleSyncError}>Dismiss</button>
          </p>}
          <div className={active === 'Supplier Payment'
            ? 'page-heading supplier-payment-page-heading'
            : active === 'GST & Stock Reports' ? 'page-heading gst-report-page-heading' : 'page-heading'}>
            <div>
              <p className="breadcrumb">MAIN MENU <span>/</span> {active.toUpperCase()}</p>
              <h1>{active === 'New Bill'
                ? 'New Bill / புதிய பில்'
                : active === 'Bill History'
                  ? 'Bill History / பில் வரலாறு'
                : active === 'Supplier Payment'
                  ? 'Supplier Payment / விற்பனையாளர் பணம் செலுத்துதல்'
                  : active}</h1>
            </div>
            {active !== 'Dashboard' && active !== 'New Bill' && active !== 'Supplier Payment' && active !== 'GST & Stock Reports' && active !== 'Users & Roles' && <button type="button" className="primary-button" onClick={() => navigateTo('New Bill')}>
              <Icon name="plus" size={18} />
              {active === 'Products' ? 'Manage Products' : active === 'Customers' ? 'Manage Customers' : active === 'Bill History' || active === 'Invoices' ? 'New Bill' : 'New Invoice'}
            </button>}
          </div>

          {active === 'Settings' ? <CompanySettings /> :
           active === 'Suppliers' ? <SupplierManagement /> :
           active === 'Purchases' ? <PurchaseManagement /> :
           active === 'New Bill' ? <BillPreparation /> :
           active === 'Bill History' || active === 'Invoices' ? <BillHistory /> :
           active === 'Supplier Payment' ? <SupplierPaymentManagement /> :
           active === 'GST & Stock Reports' ? <GSTStockReports /> :
           active === 'Users & Roles' ? window.offlineAuth ? <OfflineUserManagement session={user} /> : <EnterpriseFeature feature={active} /> :
           active === 'Products' ? <ProductInventory /> : active === 'Customers' ? <CustomerManagement isAdmin={isAdmin} /> : active === 'Payments' ? <BillingSystem /> : (
          <>
          <DashboardOverview onNavigate={navigateTo} />
          </>
          )}
        </section>
      </main>
    </div>
  )
}

export default function App() {
  const offlineAuth = typeof window !== 'undefined' ? window.offlineAuth : null
  const [loggedIn, setLoggedIn] = useState(() => {
    if (isFirebaseConfigured || isOfflineDesktopBuild || offlineAuth) return false
    try { return localStorage.getItem('ske-authenticated') === 'true' } catch { return false }
  })
  const [userSession, setUserSession] = useState(null)
  const [moduleSyncError, setModuleSyncError] = useState(lastModuleSyncError)
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured)

  useEffect(() => {
    function handleModuleSyncError(event) {
      setModuleSyncError(event.detail)
    }
    window.addEventListener('ske-module-sync-error', handleModuleSyncError)
    return () => window.removeEventListener('ske-module-sync-error', handleModuleSyncError)
  }, [])

  useEffect(() => {
    if (!window.offlineFiles) return
    const moduleData = collectModuleData()
    window.offlineFiles.initializeStorage(moduleData)
      .then(({ warning }) => {
        if (warning) announceModuleSyncMessage(warning)
      })
      .catch((error) => announceModuleSyncError(error))
  }, [])

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return

    return onAuthStateChanged(auth, (user) => {
      setLoggedIn(Boolean(user))
      setUserSession(user ? { username: user.email || 'Administrator', role: 'admin' } : null)
      setAuthReady(true)
    }, () => {
      setLoggedIn(false)
      setUserSession(null)
      setAuthReady(true)
    })
  }, [])

  function login(session) {
    if (!isFirebaseConfigured && !isOfflineDesktopBuild && !offlineAuth) localStorage.setItem('ske-authenticated', 'true')
    setUserSession(session || { username: 'Administrator', role: 'admin' })
    setLoggedIn(true)
  }

  async function logout() {
    if (offlineAuth && userSession?.sessionId) {
      await offlineAuth.logout(userSession.sessionId)
    }
    if (!isFirebaseConfigured && !isOfflineDesktopBuild && !offlineAuth) localStorage.removeItem('ske-authenticated')
    setUserSession(null)
    setLoggedIn(false)
  }

  function dismissModuleSyncError() {
    lastModuleSyncError = ''
    setModuleSyncError('')
  }

  if (!authReady) return <main className="auth-loading" role="status">Restoring your session...</main>
  return loggedIn
    ? <Dashboard
        onLogout={logout}
        user={userSession || { username: 'Administrator', role: 'admin' }}
        moduleSyncError={moduleSyncError}
        onDismissModuleSyncError={dismissModuleSyncError}
      />
    : <Login onLogin={login} />
}
