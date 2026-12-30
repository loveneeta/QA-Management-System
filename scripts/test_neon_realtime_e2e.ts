import { createRealtimeClient } from "@neon/realtime/client";
import { drizzleParsers } from "@neon/realtime-drizzle/client";
import { getRealtimeClient, liveMessagesQuery } from "../src/lib/realtime/server";
import { adminDb } from "../src/db";
import { liveMessages, type LiveMessage } from "../src/db/schema";
import ws from "ws";

// Polyfill WebSocket for Node environment if needed
if (!globalThis.WebSocket) {
  // @ts-expect-error ws polyfill
  globalThis.WebSocket = ws;
}

async function runRealtimeTest() {
  console.log("=== Testing Neon Realtime Live Query End-to-End ===");

  const realtimeUrl = process.env.NEON_REALTIME_URL;
  if (!realtimeUrl) {
    throw new Error("NEON_REALTIME_URL is not set in environment.");
  }
  const tenantId = process.env.REALTIME_TEST_TENANT_ID;
  if (!tenantId) throw new Error("REALTIME_TEST_TENANT_ID is required.");

  const channel = "qc-live-feed";

  // Step 1: Define and seal the query on the server
  console.log("1. Server: Defining and sealing live query for channel:", channel);
  const query = liveMessagesQuery(channel, tenantId);
  const realtime = getRealtimeClient();
  const sealedQuery = await realtime.seal({ query });
  console.log("Query sealed successfully on server (bearer token generated).");

  // Step 2: Create the client subscriber
  console.log("2. Client: Connecting to Neon Realtime WebSocket URL...");
  const client = createRealtimeClient({
    url: realtimeUrl,
    parsers: { ...drizzleParsers },
  });

  // Step 3: Subscribe to the sealed query
  console.log("3. Client: Subscribing to sealed query...");
  const subscription = client.subscribe(sealedQuery);

  let initialReceived = false;
  let liveRowReceived = false;
  let receivedLiveRow: LiveMessage | null = null;

  const testContent = `Batch Inspection Alert #${Date.now()} - First-5 Verified`;

  const receivedPromise = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      subscription.unsubscribe();
      client.close();
      reject(new Error("Timeout waiting for realtime subscriber update (15s)."));
    }, 15000);

    subscription.onChange((snapshot) => {
      console.log(`[Realtime Subscriber] Snapshot update received! Status: ${snapshot.status}, Rows count: ${snapshot.data?.length ?? 0}`);

      if (!initialReceived) {
        initialReceived = true;
        console.log(`[Realtime Subscriber] Initial sync complete. Current rows: ${snapshot.data?.length ?? 0}`);
        return;
      }

      // Check if newly inserted row is present
      const matched = snapshot.data?.find((row) => row.content === testContent);
      if (matched) {
        liveRowReceived = true;
        receivedLiveRow = matched;
        console.log("\n>>> LIVE CHANGE RECEIVED BY SUBSCRIBER <<<");
        console.log("Row ID:", matched.id);
        console.log("Channel:", matched.channel);
        console.log("Content:", matched.content);
        console.log("Created At:", matched.created_at);
        clearTimeout(timeout);
        subscription.unsubscribe();
        client.close();
        resolve();
      }
    });
  });

  // Wait a moment for the initial WebSocket handshake and snapshot
  await new Promise((r) => setTimeout(r, 2000));

  // Step 4: Perform the real mutation (insert row into live_messages)
  console.log("\n4. Server: Inserting new row into Neon PostgreSQL table 'live_messages'...");
  const [inserted] = await adminDb
    .insert(liveMessages)
    .values({
      channel: `${tenantId}:${channel}`,
      content: testContent,
    })
    .returning();

  console.log("Row inserted into database:");
  console.log("  ID:", inserted.id);
  console.log("  Channel:", inserted.channel);
  console.log("  Content:", inserted.content);

  // Step 5: Wait for the subscriber to receive the live row
  console.log("\n5. Waiting for subscriber to receive live change over WebSocket...");
  await receivedPromise;

  console.log("\n=== NEON REALTIME LIVE QUERY TEST PASSED SUCCESSFULLY ===");
}

runRealtimeTest().catch((err) => {
  console.error("Realtime Test Failed:", err);
  process.exit(1);
});
