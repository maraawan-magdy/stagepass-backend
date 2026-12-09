const { app } = require('./index.js');
const dotenv = require('dotenv');
dotenv.config();

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOSTNAME || 'localhost';

app.listen(PORT, HOST, () => {
    console.log('Server is running at http://' + HOST + ':' + PORT);
});