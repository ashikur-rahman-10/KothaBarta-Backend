import mongoose from "mongoose";

// serverless-e proti request-e notun connection na khule cache kora hocche
let promise;

mongoose.connection.on("disconnected", () => {
    promise = undefined; // connection mara gele porer request-e abar connect hobe
});

export function connectDB() {
    if (mongoose.connection.readyState === 1) return Promise.resolve();
    if (!promise) {
        promise = mongoose
            .connect(process.env.MONGODB_URI, {
                serverSelectionTimeoutMS: 8000, // Vercel-er time-er moddhei fail hok, jhule na thake
                socketTimeoutMS: 20000,
                maxPoolSize: 5,
                bufferCommands: false, // connection chhara query atke na theke sathe sathe error dey
            })
            .catch((err) => {
                promise = undefined;
                throw err;
            });
    }
    return promise;
}
