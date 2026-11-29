import express from 'express'
import multer from 'multer'
import { rateLimit,ipKeyGenerator } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { shadowQaInstance } from '../services/shadowAi/knowledge/shadowQaInstance.service.js'
import { createShadowQaWordUpload,registerShadowQaRoutes } from '../services/shadowAi/knowledge/shadowQaRouteConfig.js'

export default registerShadowQaRoutes({router:express.Router(),rateLimit,ipKeyGenerator,requireAdminPermission,handlers:shadowQaInstance.handlers,wordUpload:createShadowQaWordUpload({multer})})
