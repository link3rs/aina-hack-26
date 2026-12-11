// CatDecide marca quines notícies publicades són bones notícies (categoria «Positives»).
import { markPositives } from '../server/ingest'
let total = 0
for (let i = 0; i < 30; i++) { const before = total; total += await markPositives(40); console.log(`[positives] ${total}`); if (i > 0 && total === before) break }
process.exit(0)
