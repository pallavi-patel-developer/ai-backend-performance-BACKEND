import { Queue, QueueEvents, Job } from 'bullmq';
export declare function getConnectionOptions(): {
    host: string;
    port: number;
    password: string | undefined;
    username: string | undefined;
    tls: any;
    enableReadyCheck: boolean;
    maxRetriesPerRequest: any;
};
export declare const SCAN_QUEUE_NAME = "perfdoctor-scans";
export interface UrlScanJobData {
    type: 'url-scan';
    scanId: string;
    userId: string;
    url: string;
}
export interface ZipScanJobData {
    type: 'zip-scan';
    scanId: string;
    userId: string;
    filePath: string;
}
export interface GithubScanJobData {
    type: 'github-scan';
    scanId: string;
    userId: string;
    repoUrl: string;
    githubToken?: string;
}
export type ScanJobData = UrlScanJobData | ZipScanJobData | GithubScanJobData;
export declare function getScanQueue(): Queue<ScanJobData>;
export declare function getScanQueueEvents(): QueueEvents;
export declare function addScanJob(data: ScanJobData): Promise<Job<ScanJobData>>;
export declare function closeQueue(): Promise<void>;
