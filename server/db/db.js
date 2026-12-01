import mongoose from "mongoose";

export default async function connectDB(uri, options = {}) {
  const connection = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 10_000, ...options }).asPromise();
  try {
    const db = connection.db;
    await Promise.all([
      db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection("oauthStates").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection("conversations").createIndex({ owner: 1, updatedAt: -1, _id: -1 }),
    ]);
    return connection;
  } catch (error) {
    await connection.close();
    throw error;
  }
}
