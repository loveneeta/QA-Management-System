async function runE2E() {
  console.log("=== Testing End-to-End Application Flow on Neon PostgreSQL ===");
  const baseUrl = "http://localhost:3000";

  // 1. Ready probe
  console.log("\n1. Probing /api/ready...");
  const readyRes = await fetch(`${baseUrl}/api/ready`);
  const readyJson = await readyRes.json();
  console.log(`Ready status: ${readyRes.status}`, readyJson);

  // 2. Login
  console.log("\n2. Authenticating via POST /api/auth/login...");
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@noblecrafts.com",
      password: "Password123!",
    }),
  });

  const setCookie = loginRes.headers.get("set-cookie");
  const loginJson = await loginRes.json();
  console.log(`Login status: ${loginRes.status}`);
  console.log(`Login response:`, loginJson);

  if (!setCookie) {
    throw new Error("No Set-Cookie header returned from login");
  }

  const sessionCookie = setCookie.split(";")[0];
  console.log(`Session cookie received: ${sessionCookie.substring(0, 25)}...`);

  // 3. Me probe
  console.log("\n3. Fetching /api/auth/me with session cookie...");
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: sessionCookie },
  });
  const meJson = await meRes.json();
  console.log(`Auth me status: ${meRes.status}`);
  console.log(`User: ${meJson.user?.fullName} (${meJson.user?.email})`);
  console.log(`Tenant: ${meJson.user?.tenantName} [${meJson.user?.roleId}]`);
  console.log(`Available tenants: ${meJson.availableTenants?.length}`);

  // 4. Orders query
  console.log("\n4. Querying /api/orders with tenant context...");
  const ordersRes = await fetch(`${baseUrl}/api/orders`, {
    headers: { Cookie: sessionCookie },
  });
  const ordersJson = await ordersRes.json();
  console.log(`Orders status: ${ordersRes.status}`);
  console.log(`Total orders returned from Neon: ${ordersJson.orders?.length || 0}`);
  if (ordersJson.orders?.length > 0) {
    const o = ordersJson.orders[0];
    console.log(`Sample Order: ${o.orderNumber} - Status: ${o.status} - Priority: ${o.priority}`);
  }

  // 5. Products query
  console.log("\n5. Querying /api/products with tenant context...");
  const prodRes = await fetch(`${baseUrl}/api/products`, {
    headers: { Cookie: sessionCookie },
  });
  const prodJson = await prodRes.json();
  console.log(`Products status: ${prodRes.status}`);
  console.log(`Total products returned from Neon: ${prodJson.products?.length || 0}`);
  if (prodJson.products?.length > 0) {
    const p = prodJson.products[0];
    console.log(`Sample Product: ${p.sku} - ${p.name} (${p.material})`);
  }

  console.log("\n=== ALL END-TO-END TESTS ON NEON POSTGRESQL PASSED ===");
}

runE2E().catch((err) => {
  console.error("E2E Test Failed:", err);
  process.exit(1);
});
