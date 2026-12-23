# Shree Krishna Enterprise

React + Vite inventory and billing application.

## Firebase setup

1. Copy `.env.example` to `.env.local`.
2. Add the Firebase web app values from Firebase Console project settings.
3. Enable Email/Password authentication.
4. Create a Firestore `products` collection with `name`, `sku`, and `stock` fields.
5. Set `VITE_UPI_ID` for the payment QR code.
6. Set `VITE_INVOICE_EMAIL_API_URL` to a server-side email API endpoint.
7. Enter the business address, contact details, GSTIN, and UPI ID in the app's Company Settings. Sensitive business details are not included in the repository defaults.

Run the app:

```powershell
npm run dev
```

## Windows desktop installer

Build the Windows x64 setup installer with:

```powershell
npm install
npm run desktop:build
```

The installer is written to `release/Shree Krishna Enterprise Setup 0.0.0.exe`. To launch the built app without installing it, run:

```powershell
npm run desktop:dev
```

The desktop shell loads the built app locally, disables Firebase, and does not require the Vite preview server or an internet connection to open. On first launch, create the administrator username and password. The administrator can add and remove User accounts in **Users & Roles**. Admin accounts have access to every module; User accounts can access only **New Bill, Customers, Purchases, and Suppliers**. Passwords are stored as salted hashes in the Windows app data folder. Self-service password recovery is disabled; a lost password cannot currently be reset.

The installer first asks where to install the application, then asks where bill files should be stored. The writable default is `Documents/Shree Krishna Enterprise/Bills`; choose another writable folder if preferred. The installer checks that it can write to the selected folder. If an existing installation points to a protected folder, the app uses the Documents folder and displays a notice. The app creates `Module Data` and its module-specific folders (such as `Products`, `Customers`, `Bills`, and `Suppliers`) at startup. Module changes are synchronized as separate JSON files in those folders. Generated bill PDFs are saved into date-wise `YYYY-MM-DD` subfolders, and report exports are saved as PDF and CSV files in `Reports`. JSON backups remain in `Desktop/SK12345`; use Settings to save or import a backup. Browser data is not transferred automatically: download a browser backup, move it into `Desktop/SK12345`, then import it from the desktop app. Module JSON files and backups are not encrypted. Email and WhatsApp delivery require internet access and are unavailable in the offline desktop build.

## Production checks

```powershell
npm run check
npm run preview -- --host 127.0.0.1
```

Deploy the generated `dist` folder to Vercel or Netlify. The included `vercel.json` and `netlify.toml` files provide SPA fallback routing.
