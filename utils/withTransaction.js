const { pool } = require('../db');

async function withTransaction(callback) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const result = await callback(connection);

    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      // ignore: the original error is the one that matters
    }
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = withTransaction;