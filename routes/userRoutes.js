
const express = require('express');
const {
  retrieveAllUsers,
  createUser,
  retrieveUserById,
  updateUserById,
  deleteUserById,
  getEmployeesAndManagers
} = require('../controllers/userController');

const { verifyToken, verifyAdmin } = require('../middlewares/authMiddlewares');

const userRouter = express.Router();

userRouter.use(verifyToken, verifyAdmin);

userRouter.post('/', createUser);
userRouter.get('/', retrieveAllUsers);

userRouter.get('/managers', getEmployeesAndManagers);

userRouter.get('/:id', retrieveUserById);
userRouter.put('/:id', updateUserById);
userRouter.delete('/:id', deleteUserById);

module.exports = userRouter;