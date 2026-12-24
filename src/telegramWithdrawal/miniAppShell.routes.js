import express from 'express';
import { fileURLToPath } from 'node:url';
import { miniAppPage } from './miniAppPage.js';
// Mount at /telegram-withdrawal; API routes must be mounted separately and authenticated.
const router=express.Router();
const assets=new Set(['paymentView.css','paymentView.js','receiptImage.js','miniAppClient.js','miniAppStart.js']);
router.get('/',(req,res)=>{res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');res.set('Content-Security-Policy',"default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; img-src https: blob:; connect-src 'self' https:; base-uri 'none'; form-action 'none'");res.type('html').send(miniAppPage());});
router.get('/assets/:name',(req,res)=>{if(!assets.has(req.params.name))return res.sendStatus(404);res.set('X-Content-Type-Options','nosniff');res.sendFile(fileURLToPath(new URL('./'+req.params.name,import.meta.url)));});
export default router;
