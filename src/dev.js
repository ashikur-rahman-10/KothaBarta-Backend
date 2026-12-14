import "dotenv/config";

const { default: app } = await import("./kotha.js");
const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`KothaBarta API: http://localhost:${port}`));
