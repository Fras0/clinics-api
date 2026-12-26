import { metrics, trace } from '@opentelemetry/api';
import {
  AggregationTemporality,
  type PushMetricExporter,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace';
import { AwsInstrumentation } from '@opentelemetry/instrumentation-aws-sdk';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';

let sdk: NodeSDK | undefined;

class FetchTraceExporter implements SpanExporter {
  constructor(private readonly url: string) {}

  export(spans: ReadableSpan[], resultCallback: (result: { code: number }) => void): void {
    const body = {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: 'service.name', value: { stringValue: 'clinics-api' } }],
          },
          scopeSpans: [
            {
              spans: spans.map((span) => ({
                traceId: span.spanContext().traceId,
                spanId: span.spanContext().spanId,
                name: span.name,
                attributes: Object.entries(span.attributes).map(([key, value]) => ({
                  key,
                  value: { stringValue: String(value) },
                })),
              })),
            },
          ],
        },
      ],
    };
    void fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(() => resultCallback({ code: 0 }))
      .catch(() => resultCallback({ code: 1 }));
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

class FetchMetricExporter implements PushMetricExporter {
  constructor(private readonly url: string) {}

  export(metricsData: ResourceMetrics, resultCallback: (result: { code: number }) => void): void {
    void fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ resourceMetrics: metricsData }),
    })
      .then(() => resultCallback({ code: 0 }))
      .catch(() => resultCallback({ code: 1 }));
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  selectAggregationTemporality(): AggregationTemporality {
    return AggregationTemporality.CUMULATIVE;
  }
}

export function startOpenTelemetry(endpoint: string | undefined): void {
  if (endpoint === undefined || endpoint.length === 0 || sdk !== undefined) {
    return;
  }

  const base = endpoint.replace(/\/$/, '');
  sdk = new NodeSDK({
    serviceName: 'clinics-api',
    traceExporter: new FetchTraceExporter(`${base}/v1/traces`),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new FetchMetricExporter(`${base}/v1/metrics`),
        exportIntervalMillis: 5_000,
      }),
    ],
    instrumentations: [
      new HttpInstrumentation(),
      new ExpressInstrumentation(),
      new IORedisInstrumentation(),
      new AwsInstrumentation(),
      new PrismaInstrumentation(),
    ],
  });
  sdk.start();
}

export async function flushOpenTelemetry(): Promise<void> {
  if (sdk === undefined) {
    return;
  }
  await sdk.shutdown();
  sdk = undefined;
}

export function setRequestIdOnActiveSpan(requestId: string): void {
  const span = trace.getActiveSpan();
  if (span !== undefined) {
    span.setAttribute('requestId', requestId);
  }
}

export function startRequestSpan(requestId: string): { end: () => void } {
  const tracer = trace.getTracer('clinics-api');
  const span = tracer.startSpan('http.request');
  span.setAttribute('requestId', requestId);
  return {
    end: () => {
      span.end();
    },
  };
}

export function getMeter() {
  return metrics.getMeter('clinics-api');
}
