import { CreateTableCommand, CreateTableCommandInput } from '@aws-sdk/client-dynamodb';
import { client } from './dynamodb';

const PREFIX = process.env.TABLE_PREFIX || '';

const TABLES: CreateTableCommandInput[] = [
  {
    TableName: `${PREFIX}sessions`,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [
      { AttributeName: 'sessionId', AttributeType: 'S' },
    ],
    KeySchema: [{ AttributeName: 'sessionId', KeyType: 'HASH' }],
  },
  {
    TableName: `${PREFIX}bookings`,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [
      { AttributeName: 'bookingId', AttributeType: 'S' },
      { AttributeName: 'candidateId', AttributeType: 'S' },
      { AttributeName: 'interviewerId', AttributeType: 'S' },
    ],
    KeySchema: [{ AttributeName: 'bookingId', KeyType: 'HASH' }],
    GlobalSecondaryIndexes: [
      {
        IndexName: 'candidateId-index',
        KeySchema: [{ AttributeName: 'candidateId', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: 'interviewerId-index',
        KeySchema: [{ AttributeName: 'interviewerId', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      },
    ],
  },
];

async function createTable(tableDef: CreateTableCommandInput): Promise<void> {
  try {
    await client.send(new CreateTableCommand(tableDef));
    console.log(`[DB] Table ${tableDef.TableName} created`);
  } catch (err: unknown) {
    if ((err as { name?: string }).name === 'ResourceInUseException') {
      console.log(`[DB] Table ${tableDef.TableName} already exists`);
    } else {
      throw err;
    }
  }
}

export async function initTablesWithRetry(maxRetries = 15, delay = 3000): Promise<void> {
  for (let i = 0; i < maxRetries; i++) {
    try {
      for (const table of TABLES) await createTable(table);
      console.log('[DB] All tables ready');
      return;
    } catch (err: unknown) {
      console.log(`[DB] Not ready (attempt ${i + 1}/${maxRetries}): ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw new Error('Failed to initialize DynamoDB tables after retries');
}
