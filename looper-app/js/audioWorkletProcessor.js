// AudioWorklet Processor for real-time PCM recording
// This processor captures audio samples directly without MediaRecorder latency

class RecorderProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.recording = false;
        this.buffer = []; // Array of Float32Arrays for each channel
        this.bufferSize = 0;
        this.maxBufferSize = 44100 * 300; // 5 minutes at 44.1kHz (safety limit)
        this.chunkSize = 128; // Process in chunks for better performance
        this.port.onmessage = (event) => {
            if (event.data.command === 'start') {
                this.recording = true;
                this.buffer = [];
                this.bufferSize = 0;
            } else if (event.data.command === 'stop') {
                this.recording = false;
                
                // Calculate actual sample rate
                const sampleRate = event.data.sampleRate || 44100;
                
                // Calculate duration before clearing
                const duration = this.bufferSize / sampleRate;
                
                // Convert Float32Arrays to regular arrays for transfer
                // Only copy the actual recorded data (up to _writeIndex)
                const bufferArrays = this.buffer.map(channelBuffer => {
                    const writeIndex = channelBuffer._writeIndex || channelBuffer.length;
                    return Array.from(channelBuffer.subarray(0, writeIndex));
                });
                
                // Send recorded data back with metadata
                this.port.postMessage({
                    command: 'data',
                    buffer: bufferArrays,
                    sampleRate: sampleRate,
                    bufferSize: this.bufferSize,
                    duration: duration,
                    numChannels: this.buffer.length
                });
                
                // Clear buffer after sending
                this.buffer = [];
                this.bufferSize = 0;
            } else if (event.data.command === 'clear') {
                this.buffer = [];
                this.bufferSize = 0;
            }
        };
    }

    process(inputs, outputs, parameters) {
        // Only process if recording and we have input
        if (!this.recording) {
            return true;
        }
        
        // Check if we have valid input
        if (inputs.length === 0 || !inputs[0] || inputs[0].length === 0) {
            // No input yet, but keep recording
            return true;
        }

        const input = inputs[0];
        const numChannels = input.length;
        
        // Check if we have valid channel data
        if (numChannels === 0 || !input[0] || input[0].length === 0) {
            return true;
        }
        
        const frameCount = input[0].length;
        
        // Check buffer size (count frames, not individual samples)
        if (this.bufferSize + frameCount > this.maxBufferSize) {
            // Buffer full, stop recording
            this.recording = false;
            this.port.postMessage({
                command: 'bufferFull'
            });
            return false;
        }
        
        // OPTIMIZED: Process each channel using Float32Array for better performance
        for (let channel = 0; channel < numChannels; channel++) {
            const channelData = input[channel];
            
            // Initialize Float32Array buffer for this channel if needed
            if (!this.buffer[channel]) {
                // Pre-allocate with estimated size (will grow if needed)
                this.buffer[channel] = new Float32Array(this.maxBufferSize);
                this.buffer[channel]._writeIndex = 0; // Track write position
            }
            
            const channelBuffer = this.buffer[channel];
            const writeIndex = channelBuffer._writeIndex;
            
            // Check if we need to grow the buffer
            if (writeIndex + frameCount > channelBuffer.length) {
                // Grow buffer by doubling size
                const newSize = Math.min(
                    channelBuffer.length * 2,
                    this.maxBufferSize
                );
                const newBuffer = new Float32Array(newSize);
                newBuffer.set(channelBuffer.subarray(0, writeIndex));
                newBuffer._writeIndex = writeIndex;
                this.buffer[channel] = newBuffer;
            }
            
            // OPTIMIZED: Bulk copy using set() instead of push() loop
            channelBuffer.set(channelData, writeIndex);
            channelBuffer._writeIndex = writeIndex + frameCount;
        }
        
        // Update buffer size (count frames)
        this.bufferSize += frameCount;

        return true;
    }
}

registerProcessor('recorder-processor', RecorderProcessor);

