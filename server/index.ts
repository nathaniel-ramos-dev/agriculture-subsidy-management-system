import express from 'express';

const app = express();
const port = Number(process.env.API_PORT ?? 3000);

app.disable('x-powered-by');
app.use(express.json());

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok', service: 'asms-api', database: process.env.DATABASE_URL ? 'configured' : 'not-configured' });
});

app.listen(port, () => {
  console.info(`ASMS API bridge listening on http://localhost:${port}`);
});
