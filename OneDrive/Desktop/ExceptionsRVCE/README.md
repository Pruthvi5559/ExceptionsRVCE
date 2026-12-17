# Dunder Mifflin Shipment Tracker

Branch Wars 2026 · Path 4 · Checkpoint 1

The tracker shows paper shipments, their delivery status, last reported location and related incidents. A single Node.js server streams changes to every open dashboard. The seeded fleet uses simulated GPS. The app runs locally with zero package dependencies.

## Run it

Install Node.js 22 or later, then run:

```powershell
npm.cmd start
```

Open [the operations dashboard](http://127.0.0.1:3000). Run `npm.cmd test` to check the incident rules and two-client synchronization.

## Two-minute demo

1. Open the dashboard in two browser windows and click **Reset demo samples**. The reset preserves shipments you create.
2. Open **DM-1001**, bound for Scranton. Choose **Simulate GPS loss**. Leave the other dashboard on the map.
3. The tracker opens a signal-loss incident after roughly 12–16 seconds and keeps showing the last known position. An outage lasting roughly 24–28 seconds escalates to **Possibly missing**.
4. Click **Restore GPS signal**. Show the incident resolving on the other dashboard and the history remaining in the shipment details.
5. Click **Simulate traffic delay** to show the ETA moving beyond the promised delivery time. Finish with **Confirm delivery**.

## Optional phone GPS

Create a shipment with **Phone GPS**, set it to **Dispatched**, and generate a driver link. Send the link to a teammate who consents to sharing their position. The link expires after two hours or when the shipment is delivered. Generating a new link revokes the prior link for that shipment.

A real phone needs a reachable hostname with an HTTPS certificate it trusts. For a network-accessible instance, set `HOST`, `TLS_CERT`, `TLS_KEY` and `OPERATOR_PASSWORD` before starting. Set `HOST=0.0.0.0` to listen on all interfaces, then open the dashboard using the certificate hostname. Sign in as `operator` and use the password set in the environment. Supply the driver link from the dashboard hosted at that address. The mobile page uses the browser's location permission and can lose updates if it goes into the background.

## Implementation notes

- The map uses schematic road paths and seeded locations. Its ETA uses simulation progress and an adjustable traffic delay. Phone shipments show live GPS coordinates and the promised deadline.
- The demo server stores data in `.data/shipments.json` and serves one dashboard and one mobile driver page. Run one server process per data file.
- Branches and shipment events provide a starting point for later inventory and supplier features. A shared cloud service and a multi-operator account system are outside this checkpoint build.
- Submit the repository link using the coordinators' form after pushing the checkpoint to GitHub.
