import {SellerError,publicSellerError} from '../services/sellerPolicy.service.js'
export function sellerBody(req,allowed,required=[]){
  const b=req.body
  if(!b||typeof b!=='object'||Array.isArray(b)||![Object.prototype,null].includes(Object.getPrototypeOf(b))||Object.keys(b).some(k=>!allowed.includes(k))||required.some(k=>!Object.hasOwn(b,k)))throw new SellerError('SELLER_INVALID_BODY')
  return b
}
export function sellerQuery(req,allowed=[]){const q=req.query??{};if(Object.keys(q).some(k=>!allowed.includes(k)||typeof q[k]!=='string'))throw new SellerError('SELLER_INVALID_QUERY');return q}
export function sellerPrivate(req,res,next){res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, nofollow');next()}
export function sellerDisabled(_req,res){return res.status(503).json({ok:false,code:'SELLER_NOT_READY'})}
export const sellerHandler=fn=>async(req,res)=>{try{return res.status(200).json({ok:true,data:await fn(req)})}catch(e){const {status,code}=publicSellerError(e);return res.status(status).json({ok:false,code})}}
export function requireSellerMethods(service,names){if(!service||names.some(k=>typeof service[k]!=='function'))throw new TypeError('Seller service adapter incomplete')}
