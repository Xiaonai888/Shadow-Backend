// First import in server.js. Load .env before evaluating legacy flag consumers.
import dotenv from 'dotenv'
import { applySellerCompactEnvironment } from './sellerCompactEnvironment.js'

dotenv.config()
const result = applySellerCompactEnvironment(process.env)
if (result.mode === 'compact') {
  // Fixed status only; never log any environment value or secret.
  console.info('[seller-config]', result.reason)
}
