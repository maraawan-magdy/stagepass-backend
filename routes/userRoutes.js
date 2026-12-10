const express = require('express');
const {
  getMe,
  updateMe,
  retrieveAllUsers,
  retrieveUserById,
  updateUserById,
  deleteUserById
} = require('../controllers/userController');

const { verifyToken, verifyAdmin } = require('../middlewares/authMiddlewares');

const userRouter = express.Router();

userRouter.get('/me', verifyToken, getMe);
userRouter.put('/me', verifyToken, updateMe);

userRouter.use(verifyToken, verifyAdmin);

userRouter.get('/', retrieveAllUsers);
userRouter.get('/:id', retrieveUserById);
userRouter.put('/:id', updateUserById);
userRouter.delete('/:id', deleteUserById);

module.exports = userRouter;
