import { Router } from 'express';
import {
  getDeveloperProfile,
  updateDeveloperProfile,
} from '../controllers/developerController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

// Publicly viewable developer profile (for homepage & about page)
router.get('/profile', getDeveloperProfile);

// SuperAdmin only: update developer profile
router.put('/profile', protect, updateDeveloperProfile);

export default router;
