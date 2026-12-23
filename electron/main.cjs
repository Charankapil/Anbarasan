const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto')
const { mkdir, readFile, rename, stat, unlink, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')

const deriveKey = promisify(scrypt)
const accountFile = () => path.join(app.getPath('userData'), 'offline-admin.json')
const authSessions = new Map()
const moduleDataWriteQueues = new Map()
const moduleFolders = {
  'ske-products': 'Products',
  'ske-customers': 'Customers',
  'ske-invoices': 'Bills',
  'ske-deleted-customers': 'Deleted Customers',
  'ske-company-settings': 'Company Settings',
  'ske-purchases': 'Purchases',
  'ske-purchases-full': 'Purchases',
  'ske-suppliers': 'Suppliers',
  'ske-supplier-payment-records': 'Supplier Payments',
  'ske-stock-reports': 'Stock Reports',
  'ske-users': 'Users',
}
const invoiceFolderConfigFile = () => app.isPackaged
  ? path.join(process.resourcesPath, 'bill-output-dir.txt')
  : path.join(app.getPath('userData'), 'bill-output-dir.txt')
const backupFolder = () => path.join(app.getPath('desktop'), 'SK12345')
let invoiceFolderResolution = null
let invoiceFolderWarning = ''

async function ensureBackupFolder() {
  const folder = backupFolder()
  await mkdir(folder, { recursive: true })
  return folder
}

async function prepareWritableBillFolder(folder) {
  const moduleDataFolder = path.join(folder, 'Module Data')
  const folders = [
    folder,
    path.join(folder, 'Reports'),
    ...[...new Set(Object.values(moduleFolders))].map((name) => path.join(moduleDataFolder, name)),
  ]
  await Promise.all(folders.map(async (targetFolder) => {
    await mkdir(targetFolder, { recursive: true })
    const probeFile = path.join(targetFolder, `.ske-write-test-${randomBytes(8).toString('hex')}.tmp`)
    await writeFile(probeFile, '', { flag: 'wx' })
    await unlink(probeFile)
  }))
}

async function resolveInvoiceFolder() {
  let folder
  try {
    folder = (await readFile(invoiceFolderConfigFile(), 'utf8')).trim()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    folder = path.join(app.getPath('documents'), 'Shree Krishna Enterprise', 'Bills')
  }

  if (!path.isAbsolute(folder)) {
    throw new Error('The saved bill folder is invalid. Run the installer again and choose a valid folder.')
  }

  try {
    await prepareWritableBillFolder(folder)
    invoiceFolderWarning = ''
    return folder
  } catch (folderError) {
    const fallbackFolder = path.join(app.getPath('documents'), 'Shree Krishna Enterprise', 'Bills')
    try {
      await prepareWritableBillFolder(fallbackFolder)
    } catch (fallbackError) {
      throw new Error(`Cannot write to the selected bill folder (${folderError.message}) or the fallback folder (${fallbackError.message}).`)
    }
    invoiceFolderWarning = `The selected bill folder is not writable. Bills and module data are being saved to ${fallbackFolder}.`
    console.warn(invoiceFolderWarning, folderError)
    return fallbackFolder
  }
}

async function ensureInvoiceFolder() {
  if (!invoiceFolderResolution) {
    const pendingResolution = resolveInvoiceFolder()
    invoiceFolderResolution = pendingResolution
    pendingResolution.catch(() => {
      if (invoiceFolderResolution === pendingResolution) invoiceFolderResolution = null
    })
  }
  return invoiceFolderResolution
}

function getModuleFolderName(key) {
  if (moduleFolders[key]) return moduleFolders[key]
  return key.slice(4).split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

async function ensureBillStorageFolders() {
  const billFolder = await ensureInvoiceFolder()
  const moduleDataFolder = path.join(billFolder, 'Module Data')
  const folderNames = [...new Set(Object.values(moduleFolders))]
  await Promise.all([
    mkdir(path.join(billFolder, 'Reports'), { recursive: true }),
    ...folderNames.map((name) => mkdir(path.join(moduleDataFolder, name), { recursive: true })),
  ])
  return { billFolder, moduleDataFolder, warning: invoiceFolderWarning }
}

function isValidBackup(backup) {
  return backup !== null &&
    typeof backup === 'object' &&
    !Array.isArray(backup) &&
    Object.entries(backup).some(([key, value]) => key.startsWith('ske-') && typeof value === 'string')
}

function parseAccounts(text) {
  const saved = JSON.parse(text)
  const accounts = Array.isArray(saved?.accounts)
    ? saved.accounts
    : saved && typeof saved.username === 'string'
      ? [{ ...saved, role: 'admin' }]
      : null
  if (!accounts || !accounts.some((account) => account?.role === 'admin') || accounts.some((account) =>
    typeof account?.username !== 'string' ||
    typeof account.salt !== 'string' ||
    typeof account.passwordHash !== 'string' ||
    !['admin', 'user'].includes(account.role),
  )) {
    throw new Error('The saved offline accounts are invalid.')
  }
  return accounts
}

// A copy of the (hashed) accounts is kept in the same browser storage as the
// business data. If the account file is deleted or damaged, the accounts come
// back from this copy, so first-time setup cannot be reopened over existing data.
const accountCopyKey = 'offline-account-copy'

async function readAccountCopy(webContents) {
  const text = await webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(accountCopyKey)})`)
  return text === null ? null : parseAccounts(text)
}

async function saveAccountCopy(webContents, accounts) {
  const text = JSON.stringify({ version: 1, accounts })
  await webContents.executeJavaScript(`localStorage.setItem(${JSON.stringify(accountCopyKey)}, ${JSON.stringify(text)})`)
  webContents.session.flushStorageData()
}

async function readAccounts(webContents) {
  let fileError
  try {
    return parseAccounts(await readFile(accountFile(), 'utf8'))
  } catch (error) {
    fileError = error
  }
  const accounts = await readAccountCopy(webContents)
  if (accounts) {
    await writeAccounts(accounts, webContents)
    return accounts
  }
  if (fileError.code === 'ENOENT') return null
  throw fileError
}

async function writeAccounts(accounts, webContents) {
  const file = accountFile()
  await mkdir(path.dirname(file), { recursive: true })
  const temporaryFile = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporaryFile, JSON.stringify({ version: 1, accounts }), { encoding: 'utf8', mode: 0o600 })
  await rename(temporaryFile, file)
  await saveAccountCopy(webContents, accounts)
}

function createAuthSession(account) {
  const sessionId = randomBytes(32).toString('hex')
  const session = { username: account.username, role: account.role, sessionId }
  authSessions.set(sessionId, { username: account.username, role: account.role })
  return session
}

function requireAdminSession(sessionId) {
  const session = authSessions.get(sessionId)
  if (!session || session.role !== 'admin') {
    throw new Error('Administrator access is required for user management.')
  }
}

function isValidCredentials(username, password) {
  return typeof username === 'string' &&
    username.trim().length > 0 &&
    username.trim().length <= 80 &&
    typeof password === 'string' &&
    password.length >= 8 &&
    password.length <= 1024
}

ipcMain.handle('offline-auth:get-state', async (event) => ({
  configured: Boolean((await readAccounts(event.sender))?.some((account) => account.role === 'admin')),
}))

ipcMain.handle('offline-auth:setup', async (event, credentials) => {
  const username = typeof credentials?.username === 'string' ? credentials.username.trim() : ''
  const password = credentials?.password
  if (!isValidCredentials(username, password)) {
    return { success: false, message: 'Enter a username and a password with at least 8 characters.' }
  }
  const accounts = await readAccounts(event.sender) || []
  if (accounts.some((account) => account.role === 'admin')) {
    return { success: false, message: 'An administrator account is already set up.' }
  }

  const salt = randomBytes(16)
  const passwordHash = await deriveKey(password, salt, 64)
  const adminAccount = {
    username,
    salt: salt.toString('base64'),
    passwordHash: passwordHash.toString('base64'),
    role: 'admin',
  }
  accounts.push(adminAccount)
  await writeAccounts(accounts, event.sender)
  return { success: true, session: createAuthSession(adminAccount) }
})

ipcMain.handle('offline-auth:login', async (event, credentials) => {
  const username = typeof credentials?.username === 'string' ? credentials.username.trim() : ''
  const password = credentials?.password
  if (typeof password !== 'string' || password.length === 0) return { success: false }

  const accounts = await readAccounts(event.sender)
  const account = accounts?.find((candidate) => candidate.username.toLowerCase() === username.toLowerCase())
  if (!account) return { success: false }

  const salt = Buffer.from(account.salt, 'base64')
  const expectedHash = Buffer.from(account.passwordHash, 'base64')
  if (salt.length !== 16 || expectedHash.length !== 64) {
    throw new Error('The saved offline account is invalid.')
  }
  const actualHash = await deriveKey(password, salt, expectedHash.length)
  const passwordMatches = timingSafeEqual(expectedHash, actualHash)
  if (!passwordMatches) return { success: false }
  await saveAccountCopy(event.sender, accounts)
  return { success: true, session: createAuthSession(account) }
})

ipcMain.handle('offline-auth:logout', async (_event, sessionId) => ({
  success: authSessions.delete(sessionId),
}))

ipcMain.handle('offline-auth:list-users', async (event, sessionId) => {
  requireAdminSession(sessionId)
  const accounts = await readAccounts(event.sender) || []
  return accounts.map(({ username, role }) => ({ username, role }))
})

ipcMain.handle('offline-auth:create-user', async (event, request) => {
  requireAdminSession(request?.sessionId)
  const username = typeof request?.username === 'string' ? request.username.trim() : ''
  const password = request?.password
  if (!isValidCredentials(username, password)) {
    return { success: false, message: 'Enter a username and a password with at least 8 characters.' }
  }

  const accounts = await readAccounts(event.sender) || []
  if (accounts.some((account) => account.username.toLowerCase() === username.toLowerCase())) {
    return { success: false, message: 'That username is already in use.' }
  }

  const salt = randomBytes(16)
  const passwordHash = await deriveKey(password, salt, 64)
  accounts.push({
    username,
    salt: salt.toString('base64'),
    passwordHash: passwordHash.toString('base64'),
    role: 'user',
  })
  await writeAccounts(accounts, event.sender)
  return { success: true }
})

ipcMain.handle('offline-auth:remove-user', async (event, request) => {
  requireAdminSession(request?.sessionId)
  const username = typeof request?.username === 'string' ? request.username.trim() : ''
  const accounts = await readAccounts(event.sender) || []
  const account = accounts.find((candidate) => candidate.username.toLowerCase() === username.toLowerCase())
  if (!account) return { success: false, message: 'That account no longer exists.' }
  if (account.role !== 'user') return { success: false, message: 'Administrator accounts cannot be removed here.' }
  await writeAccounts(accounts.filter((candidate) => candidate !== account), event.sender)
  return { success: true }
})

ipcMain.handle('offline-backup:get-folder', ensureBackupFolder)
ipcMain.handle('offline-files:get-invoice-folder', ensureInvoiceFolder)

async function writeModuleData(moduleData) {
  if (!moduleData || typeof moduleData !== 'object' || Array.isArray(moduleData)) {
    throw new Error('Module data must be an object.')
  }
  const entries = Object.entries(moduleData).filter(([key]) =>
    key !== 'ske-active-page' && key !== 'ske-authenticated',
  )
  let totalSize = 0
  for (const [key, value] of entries) {
    if (!/^ske-[a-z0-9-]+$/i.test(key) || typeof value !== 'string') {
      throw new Error('Module data contains an invalid key or value.')
    }
    totalSize += Buffer.byteLength(value, 'utf8')
    if (Buffer.byteLength(value, 'utf8') > 10 * 1024 * 1024 || totalSize > 50 * 1024 * 1024) {
      throw new Error('Module data is too large to synchronize.')
    }
  }
  if (entries.length === 0) return

  const folder = path.join(await ensureInvoiceFolder(), 'Module Data')
  await mkdir(folder, { recursive: true })
  await Promise.all(entries.map(async ([key, value]) => {
    let serialized
    try {
      serialized = JSON.stringify(JSON.parse(value), null, 2)
    } catch {
      serialized = JSON.stringify(value, null, 2)
    }

    const moduleFolder = path.join(folder, getModuleFolderName(key))
    await mkdir(moduleFolder, { recursive: true })
    const file = path.join(moduleFolder, `${key.slice(4).toLowerCase()}.json`)
    const previousWrite = moduleDataWriteQueues.get(key) || Promise.resolve()
    const currentWrite = previousWrite.catch(() => {}).then(async () => {
      const temporaryFile = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      await writeFile(temporaryFile, serialized, { encoding: 'utf8', mode: 0o600 })
      await rename(temporaryFile, file)
    })
    moduleDataWriteQueues.set(key, currentWrite)
    try {
      await currentWrite
    } finally {
      if (moduleDataWriteQueues.get(key) === currentWrite) moduleDataWriteQueues.delete(key)
    }
  }))
}

ipcMain.handle('offline-files:sync-module-data', async (_event, moduleData) => {
  await writeModuleData(moduleData)
  return { success: true }
})

ipcMain.handle('offline-files:initialize-storage', async (_event, moduleData) => {
  const folders = await ensureBillStorageFolders()
  await writeModuleData(moduleData)
  return folders
})

ipcMain.handle('offline-backup:save', async (_event, backup) => {
  if (!isValidBackup(backup)) throw new Error('There is no valid application data to back up.')

  const folder = await ensureBackupFolder()
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(folder, `shree-krishna-backup-${timestamp}.json`)
  await writeFile(file, JSON.stringify(backup, null, 2), { encoding: 'utf8', mode: 0o600 })
  return { fileName: path.basename(file) }
})

ipcMain.handle('offline-backup:save-invoice-pdf', async (_event, request) => {
  const dateFolderName = request?.dateFolderName
  const fileName = request?.fileName
  const pdf = request?.pdf
  const dateValue = typeof dateFolderName === 'string' ? Date.parse(`${dateFolderName}T00:00:00.000Z`) : NaN
  if (!Number.isFinite(dateValue) || new Date(dateValue).toISOString().slice(0, 10) !== dateFolderName) {
    throw new Error('Invoice date must use YYYY-MM-DD format.')
  }
  if (typeof fileName !== 'string' || path.basename(fileName) !== fileName || !fileName.toLowerCase().endsWith('.pdf')) {
    throw new Error('Invoice PDF filename is invalid.')
  }

  const pdfBuffer = pdf instanceof ArrayBuffer
    ? Buffer.from(pdf)
    : ArrayBuffer.isView(pdf)
      ? Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength)
      : null
  if (!pdfBuffer || pdfBuffer.length < 5 || pdfBuffer.length > 25 * 1024 * 1024 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('The invoice PDF data is invalid or too large.')
  }

  const folder = path.join(await ensureInvoiceFolder(), dateFolderName)
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, fileName), pdfBuffer)
  return { fileName }
})

ipcMain.handle('offline-reports:save', async (_event, request) => {
  const reportName = request?.reportName
  const csv = request?.csv
  const pdf = request?.pdf
  if (typeof reportName !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/i.test(reportName)) {
    throw new Error('Report filename is invalid.')
  }
  if (typeof csv !== 'string' || Buffer.byteLength(csv, 'utf8') > 20 * 1024 * 1024) {
    throw new Error('The report CSV data is invalid or too large.')
  }
  const pdfBuffer = pdf instanceof ArrayBuffer
    ? Buffer.from(pdf)
    : ArrayBuffer.isView(pdf)
      ? Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength)
      : null
  if (!pdfBuffer || pdfBuffer.length < 5 || pdfBuffer.length > 25 * 1024 * 1024 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('The report PDF data is invalid or too large.')
  }

  await writeModuleData(request.moduleData)
  const folder = path.join(await ensureInvoiceFolder(), 'Reports')
  await mkdir(folder, { recursive: true })
  const timestamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`
  const baseName = `${reportName}-${timestamp}`
  const csvFileName = `${baseName}.csv`
  const pdfFileName = `${baseName}.pdf`
  await writeFile(path.join(folder, csvFileName), csv, { encoding: 'utf8', mode: 0o600 })
  await writeFile(path.join(folder, pdfFileName), pdfBuffer, { mode: 0o600 })
  return { folderName: 'Reports', csvFileName, pdfFileName }
})

ipcMain.handle('offline-backup:import', async () => {
  const folder = await ensureBackupFolder()
  const options = {
    title: 'Select a Shree Krishna Enterprise backup',
    defaultPath: folder,
    properties: ['openFile'],
    filters: [{ name: 'JSON backup', extensions: ['json'] }],
  }
  const parentWindow = BrowserWindow.getFocusedWindow()
  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return { canceled: true }

  const file = result.filePaths[0]
  const fileStats = await stat(file)
  if (fileStats.size > 25 * 1024 * 1024) throw new Error('Backup files must be smaller than 25 MB.')

  const backup = JSON.parse(await readFile(file, 'utf8'))
  if (!isValidBackup(backup)) throw new Error('The selected file is not a valid application backup.')
  return { canceled: false, backup }
})

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1024,
    minHeight: 640,
    autoHideMenuBar: true,
    backgroundColor: '#f5f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault()
  })

  window.loadFile(path.join(__dirname, '..', 'dist', 'index.html')).catch((error) => {
    console.error('Unable to load the desktop application:', error)
  })
}

// Two copies running at once could issue the same bill number or overwrite each other's data.
const isFirstInstance = app.requestSingleInstanceLock()
if (!isFirstInstance) app.quit()

app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows()
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.focus()
})

app.whenReady().then(() => {
  if (!isFirstInstance) return
  app.setAppUserModelId('com.shreekrishna.enterprise')
  ensureBackupFolder().catch((error) => {
    console.error('Unable to create the desktop backup folder:', error)
  })
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
