# Turtle-Watch Studio

**Quality-Aware Multimodal Explainable AI for ADHD-Related Attention Screening**  
University of Dubai — College of Engineering and IT (ENPR 401 Graduation Project I)

## Key Features
- **Interactive Turtle-Watch Entry & Role-Based Workspace**: Dedicated Participant, Clinician/Researcher, and Administrator views with optional demo PIN lock (`4010`) and NFR-04 score privacy.
- **Gamified Attention Screening Battery (BALLADEER-Aligned)**: Full-screen 9-point eye-tracking calibration (MediaPipe 3D Iris, WebGazer, IrisVision, or Cursor Demo), *Attention Robots*, *Attention Slackline*, and Phase 1 Video Testbed.
- **Quality-Aware ML & Explainability**: Real-time Signal Quality Index (SQI), fragmentation analysis, Random Forest & XGBoost screening inference, SHAP feature attributions, and interactive CSV/JSON What-If Experiment Lab.
- **Registry, Longitudinal Progress & Hardware Hub**: Patient follow-up trend tracking, Admin audit logs, RealEye.io integration, and ESP32-S3 IMU/PPG telemetry studio.

## Tech Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS
- **Backend**: Node.js, Express (`server.ts`)
- **Eye Tracking**: MediaPipe FaceMesh 3D Iris, WebGazer.js, RealEye.io API proxy

## Local Setup

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Hardware Simulation

The standard `npm run dev` command starts the existing Studio server without a virtual device. To run the independent synthetic wearable emulator alongside the server, use:

```bash
npm run dev:hardware
```

The hardware panel supports optional browser BLE GATT discovery and connection, but physical sensor values are not read; measurements and saved hardware recordings are synthetic. Synthetic hardware measurements are supplemental engineering data and are not used by the ML models. Physical integration requires compatible firmware, a defined GATT service/characteristic, packet decoding, and validation.

Run the emulator checks with `npm run test:hardware` and `npm run test:assessment`.

## Production Build & Start

```bash
npm run build
npm start
```

## Environment Variables
Copy `.env.example` to `.env` and set optional values as needed:
- `REALEYE_API_TOKEN` (optional): RealEye.io API token for cloud study sync.
- `REALEYE_STUDY_ID` (optional): Default RealEye study ID.

> *Decision Support Prototype Only — not a clinical diagnostic medical device.*
