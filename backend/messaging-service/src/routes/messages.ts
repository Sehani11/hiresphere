import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';
import { pushToUser } from '../utils/messaging-ws';

const router = Router();
const MESSAGES_TABLE = `${process.env.TABLE_PREFIX || ''}messages`;
const CONVERSATIONS_TABLE = `${process.env.TABLE_PREFIX || ''}conversations`;

function makeConversationId(a: string, b: string): string {
  return [a, b].sort().join('#');
}

interface Message {
  conversationId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  content: string;
  sentAt: string;
}

interface ConversationMeta {
  userId: string;
  otherUserId: string;
  otherUserName: string;
  conversationId: string;
  lastMessage: string;
  lastMessageAt: string;
}

// POST / — send a message
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { receiverId, receiverName, content } = req.body as Partial<Message>;
  if (!receiverId || !content) {
    res.status(400).json({ message: 'receiverId and content are required' });
    return;
  }
  if (receiverId === req.user!.userId) {
    res.status(400).json({ message: 'Cannot send a message to yourself' });
    return;
  }

  const conversationId = makeConversationId(req.user!.userId, receiverId);
  const messageId = `${Date.now()}#${uuidv4()}`;
  const sentAt = new Date().toISOString();

  try {
    const message: Message = {
      conversationId,
      messageId,
      senderId: req.user!.userId,
      senderName: req.user!.name,
      receiverId,
      receiverName: receiverName ?? receiverId,
      content,
      sentAt,
    };
    await docClient.send(new PutCommand({ TableName: MESSAGES_TABLE, Item: message }));

    // Push to recipient in real-time if they're connected via WebSocket
    pushToUser(receiverId, { type: 'message', message });
    // Also push to sender so multi-tab scenarios stay in sync
    pushToUser(req.user!.userId, { type: 'message', message });

    const senderMeta: ConversationMeta = {
      userId: req.user!.userId,
      otherUserId: receiverId,
      otherUserName: receiverName ?? receiverId,
      conversationId,
      lastMessage: content,
      lastMessageAt: sentAt,
    };
    const receiverMeta: ConversationMeta = {
      userId: receiverId,
      otherUserId: req.user!.userId,
      otherUserName: req.user!.name,
      conversationId,
      lastMessage: content,
      lastMessageAt: sentAt,
    };
    await docClient.send(new PutCommand({ TableName: CONVERSATIONS_TABLE, Item: senderMeta }));
    await docClient.send(new PutCommand({ TableName: CONVERSATIONS_TABLE, Item: receiverMeta }));

    res.status(201).json({ message: 'Message sent', data: message });
  } catch (err) {
    console.error('[send-message]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /conversations — list all conversations for the current user
router.get('/conversations', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: CONVERSATIONS_TABLE,
      KeyConditionExpression: 'userId = :uid',
      ExpressionAttributeValues: { ':uid': req.user!.userId },
    }));
    res.json({ conversations: result.Items ?? [] });
  } catch (err) {
    console.error('[get-conversations]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /conversations/:userId — get all messages in a conversation
router.get('/conversations/:userId', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const conversationId = makeConversationId(req.user!.userId, req.params.userId);
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: MESSAGES_TABLE,
      KeyConditionExpression: 'conversationId = :cid',
      ExpressionAttributeValues: { ':cid': conversationId },
      ScanIndexForward: true,
    }));
    res.json({ messages: result.Items ?? [] });
  } catch (err) {
    console.error('[get-messages]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
