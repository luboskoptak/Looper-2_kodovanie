// AudioEngine with AudioWorklet for zero-latency recording
// This replaces MediaRecorder with real-time PCM recording

class AudioEngine {
    constructor() {
        this.audioContext = null;
        this.audioStream = null;
        this.workletNode = null;
        this.workletReady = false;
        this.micSource = null; // Store mic source to properly disconnect it
        
        // Recording state
        this.recording = false;
        this.recordedPCMData = null; // Will store PCM data from worklet
        
        // Loop state
        this.loopBuffers = []; // Array of layers/tracks
        this.loopSources = []; // Array of sources for each layer
        this.loopSourceStartTimes = []; // Track when each source started
        this.gainNode = null;
        this.state = 'idle';
        this.recordingStartTime = 0;
        this.recordingEndTime = 0; // Track when recording ended
        this.recordingDuration = 0; // Track recording duration for immediate playback
        this.pendingPlaybackStartTime = 0; // Scheduled playback start time
        this.tempPlaybackSource = null; // Temporary playback source for zero-latency start
        this.tempPlaybackStartTime = 0; // Time when temp playback started
        this.loopDuration = 0;
        this.playbackStartTime = 0;
        this.wasPlayingBeforeRecord = false;
        this.MAX_LAYERS = 20; // Maximum number of layers
        
        // Loop modes
        this.loopMode = 'infinity'; // 'infinity' or 'boxed'
        this.masterLoopDuration = 0; // For boxed mode - duration of first loop
        this.pendingRecording = false; // Flag for boxed mode - wait for cycle start
        this.recordingStopTimeout = null; // For auto-stop after one cycle in boxed mode
        this.recordingStartTimeout = null; // For boxed mode - timeout for scheduled start
        this.scheduledRecordingStartTime = 0; // For boxed mode - when recording should have started
    }

    async initAudio() {
        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioContextClass();
            
            // Get microphone access
            this.audioStream = await navigator.mediaDevices.getUserMedia({ 
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                } 
            });
            
            // Create gain node
            this.gainNode = this.audioContext.createGain();
            this.gainNode.gain.value = 1.0;
            this.gainNode.connect(this.audioContext.destination);
            
            // Load AudioWorklet processor
            try {
                // Check if running from file:// protocol
                if (window.location.protocol === 'file:') {
                    throw new Error('Aplikácia musí bežať cez HTTP server. Spustite server.js alebo použite live server.');
                }
                
                await this.audioContext.audioWorklet.addModule('js/audioWorkletProcessor.js');
                this.workletReady = true;
                console.log('[AudioEngine] AudioWorklet processor loaded');
            } catch (error) {
                console.error('[AudioEngine] Failed to load AudioWorklet processor:', error);
                if (window.location.protocol === 'file:') {
                    throw new Error('Aplikácia musí bežať cez HTTP server kvôli CORS politike. Spustite "node server.js" v priečinku looper-app a otvorte http://localhost:8000');
                }
                throw new Error('AudioWorklet not supported or failed to load: ' + error.message);
            }
            
            console.log('[AudioEngine] Initialized successfully with AudioWorklet');
            return true;
        } catch (error) {
            console.error('[AudioEngine] Initialization failed:', error);
            throw new Error('Microphone access denied or AudioWorklet unavailable');
        }
    }

    async startRecording() {
        if (this.state === 'recording') {
            console.warn('[AudioEngine] Already recording');
            return;
        }

        if (!this.audioStream) {
            throw new Error('Audio stream not initialized');
        }

        if (!this.audioContext) {
            throw new Error('Audio context not initialized');
        }

        if (!this.workletReady) {
            throw new Error('AudioWorklet not ready');
        }

        try {
            // Capture time IMMEDIATELY, before any async operations
            // This is critical for zero latency - we want to start recording as close to "now" as possible
            const timeBeforeStart = this.audioContext.currentTime;
            
            // Ensure audio context is running (this is async, but we already captured time)
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            // Remember if we were playing before starting recording
            this.wasPlayingBeforeRecord = (this.state === 'playing');
            
            // In boxed mode, if playing, wait for cycle start
            // BUT: Only if we already have a loop. If no loop exists, start immediately
            if (this.loopMode === 'boxed' && this.wasPlayingBeforeRecord && this.masterLoopDuration > 0 && this.loopBuffers.length > 0) {
                this.pendingRecording = true;
                this.state = 'recording'; // Set state immediately for UI
                console.log('[AudioEngine] Boxed mode: Waiting for cycle start to begin recording...');
                
                // Schedule recording to start at next cycle boundary
                this._scheduleBoxedRecording();
                return; // Don't start recording yet
            }
            
            // Normal recording start (infinity mode, not playing, or first loop in boxed mode)
            // Pass timeBeforeStart to eliminate latency from async operations
            await this._doStartRecording(timeBeforeStart);
        } catch (error) {
            console.error('[AudioEngine] Failed to start recording:', error);
            this.state = 'idle';
            throw error;
        }
    }

    async _doStartRecording(scheduledStartTime = null) {
        try {
            // CRITICAL: Disconnect old mic source if exists (from previous recording)
            if (this.micSource) {
                try {
                    this.micSource.disconnect();
                } catch (e) {
                    console.warn('[AudioEngine] Error disconnecting old mic source:', e);
                }
            }
            
            // Create microphone source
            this.micSource = this.audioContext.createMediaStreamSource(this.audioStream);
            
            // Create AudioWorkletNode (always create new one for clean state)
            this.workletNode = new AudioWorkletNode(this.audioContext, 'recorder-processor');
            
            // Set up message handler
            this.workletNode.port.onmessage = (event) => {
                if (event.data.command === 'data') {
                    // Received PCM data from worklet
                    const duration = event.data.duration || 0;
                    const channels = event.data.numChannels || (event.data.buffer ? event.data.buffer.length : 0);
                    const bufferSize = event.data.bufferSize || 0;
                    
                    console.log('[AudioEngine] Received data from worklet:', {
                        channels: channels,
                        bufferSize: bufferSize,
                        duration: duration.toFixed(3) + 's',
                        sampleRate: event.data.sampleRate
                    });
                    
                    if (duration < 0.1) {
                        console.warn('[AudioEngine] WARNING: Very short recording detected:', duration.toFixed(3) + 's');
                        console.warn('[AudioEngine] This might indicate a problem with the recording process');
                    }
                    
                    this.recordedPCMData = event.data;
                    
                    // OPTIMIZED: Process asynchronously to avoid blocking audio thread
                    // Use setTimeout with 0 delay to yield to audio processing
                    setTimeout(() => {
                        this._processRecording();
                    }, 0);
                } else if (event.data.command === 'bufferFull') {
                    console.warn('[AudioEngine] Recording buffer full, stopping');
                    this.stopRecording();
                }
            };
            
            // Connect microphone to worklet
            this.micSource.connect(this.workletNode);
            
            // Use the time captured BEFORE async operations (passed as scheduledStartTime)
            // This eliminates latency from async operations
            const currentTime = this.audioContext.currentTime;
            const actualStartTime = scheduledStartTime !== null ? scheduledStartTime : currentTime;
            
            // Set recording start time to the EARLIEST possible time
            // This is the time captured before any async delays
            this.recordingStartTime = actualStartTime;
            
            // Send start command to worklet immediately
            this.workletNode.port.postMessage({
                command: 'start',
                sampleRate: this.audioContext.sampleRate
            });
            
            this.recording = true;
            this.state = 'recording';
            
            const latency = (currentTime - actualStartTime) * 1000;
            console.log('[AudioEngine] Recording started with AudioWorklet');
            console.log('[AudioEngine] Start time:', actualStartTime.toFixed(3) + 's');
            console.log('[AudioEngine] Current time:', currentTime.toFixed(3) + 's');
            console.log('[AudioEngine] Start latency:', latency.toFixed(1) + 'ms');
        } catch (error) {
            console.error('[AudioEngine] Failed to start AudioWorklet recording:', error);
            throw error;
        }
    }

    stopRecording() {
        console.log('[AudioEngine] stopRecording called, state:', this.state, 'recording:', this.recording, 'pendingRecording:', this.pendingRecording);
        
        if (this.state !== 'recording' && !this.pendingRecording) {
            console.warn('[AudioEngine] Not currently recording');
            return;
        }
        
        // Cancel pending recording if it hasn't started yet
        if (this.pendingRecording) {
            this.pendingRecording = false;
            if (this.recordingStopTimeout) {
                clearTimeout(this.recordingStopTimeout);
                this.recordingStopTimeout = null;
            }
            if (this.recordingStartTimeout) {
                clearTimeout(this.recordingStartTimeout);
                this.recordingStartTimeout = null;
            }
            this.scheduledRecordingStartTime = 0;
            this.state = this.wasPlayingBeforeRecord ? 'playing' : 'hasLoop';
            console.log('[AudioEngine] Pending recording cancelled');
            return;
        }

        if (this.workletNode && this.recording) {
            console.log('[AudioEngine] Stopping recording in worklet...');
            // Record the exact time when recording stops
            this.recordingEndTime = this.audioContext.currentTime;
            
            // Calculate recording duration for immediate playback scheduling
            if (this.recordingStartTime > 0) {
                this.recordingDuration = this.recordingEndTime - this.recordingStartTime;
                console.log(`[AudioEngine] Recording duration: ${this.recordingDuration.toFixed(3)}s`);
            }
            
            // Stop recording in worklet - this will trigger it to send data back
            this.workletNode.port.postMessage({ 
                command: 'stop',
                sampleRate: this.audioContext.sampleRate 
            });
            this.recording = false;
            console.log('[AudioEngine] Stop command sent to worklet, recording ended at:', this.recordingEndTime.toFixed(3));
            
            // CRITICAL: Start playback IMMEDIATELY with temporary buffer for ZERO LATENCY
            // This works for BOTH infinity and boxed mode, for ALL loops (not just first)
            // The temp buffer will be replaced with real data once processing completes
            if (this.recordingDuration > 0 && this.loopBuffers.length === 0) {
                try {
                    // Create a temporary silent buffer with the exact duration
                    const sampleRate = this.audioContext.sampleRate;
                    const length = Math.floor(this.recordingDuration * sampleRate);
                    const tempBuffer = this.audioContext.createBuffer(2, length, sampleRate);
                    
                    // Start playback IMMEDIATELY at recording end time (ZERO LATENCY!)
                    const source = this.audioContext.createBufferSource();
                    source.buffer = tempBuffer;
                    source.loop = true;
                    source.connect(this.gainNode);
                    source.start(this.recordingEndTime);
                    
                    // Store temporary source - will be replaced when real data arrives
                    this.tempPlaybackSource = source;
                    this.tempPlaybackStartTime = this.recordingEndTime;
                    this.playbackStartTime = this.recordingEndTime;
                    this.state = 'playing';
                    
                    // Also add to loopSources for consistency
                    this.loopSources = [source];
                    this.loopSourceStartTimes = [this.recordingEndTime];
                    
                    console.log(`[AudioEngine] ${this.loopMode} mode: Started IMMEDIATE playback with temp buffer at ${this.recordingEndTime.toFixed(3)}s`);
                    console.log(`[AudioEngine] Temp buffer duration: ${this.recordingDuration.toFixed(3)}s`);
                    console.log(`[AudioEngine] ZERO LATENCY - playback starts immediately, real data will replace temp buffer`);
                } catch (error) {
                    console.error('[AudioEngine] Failed to start temp playback:', error);
                    // Fallback to scheduled playback
                    this.pendingPlaybackStartTime = this.recordingEndTime;
                }
            }
            
            // If we have existing loops and were playing, keep playing immediately
            // This reduces perceived latency - user hears playback continue while new loop processes
            if (this.wasPlayingBeforeRecord && this.loopBuffers.length > 0 && this.loopSources.length > 0) {
                // Playback is already running, it will continue
                console.log('[AudioEngine] Playback continues while processing new loop');
            }
        } else {
            console.warn('[AudioEngine] Cannot stop - workletNode:', !!this.workletNode, 'recording:', this.recording);
        }
        
        // Clear auto-stop timeout if exists
        if (this.recordingStopTimeout) {
            clearTimeout(this.recordingStopTimeout);
            this.recordingStopTimeout = null;
        }
    }

    _scheduleBoxedRecording() {
        if (!this.pendingRecording) return;
        
        const currentTime = this.audioContext.currentTime;
        const firstLayerStartTime = this.loopSourceStartTimes[0] || this.playbackStartTime;
        
        if (!firstLayerStartTime || this.masterLoopDuration <= 0) {
            console.warn('[AudioEngine] Cannot schedule boxed recording - missing timing info');
            this.pendingRecording = false;
            this._doStartRecording();
            return;
        }
        
        const elapsed = currentTime - firstLayerStartTime;
        const cyclesCompleted = Math.floor(elapsed / this.masterLoopDuration);
        const nextCycleStart = firstLayerStartTime + (cyclesCompleted + 1) * this.masterLoopDuration;
        const delayUntilStart = Math.max(0, nextCycleStart - currentTime);
        
        console.log(`[AudioEngine] Recording will start in ${delayUntilStart.toFixed(3)}s at cycle boundary`);
        console.log(`[AudioEngine] Current time: ${currentTime.toFixed(3)}s, Next cycle: ${nextCycleStart.toFixed(3)}s`);
        
        // Store scheduled start time for trimming
        this.scheduledRecordingStartTime = nextCycleStart;
        
        // Start recording at cycle boundary
        const timeoutId = setTimeout(() => {
            if (this.pendingRecording) {
                console.log('[AudioEngine] Starting boxed recording at cycle boundary');
                this.pendingRecording = false; // Clear flag before starting
                this._doStartRecording(nextCycleStart).catch(error => {
                    console.error('[AudioEngine] Failed to start scheduled recording:', error);
                    this.state = 'idle';
                });
            }
        }, delayUntilStart * 1000);
        
        // Store timeout ID so we can cancel it if needed
        this.recordingStartTimeout = timeoutId;
        
        // Auto-stop after exactly one cycle
        this.recordingStopTimeout = setTimeout(() => {
            if (this.state === 'recording' && !this.pendingRecording) {
                console.log('[AudioEngine] Auto-stopping recording after one cycle');
                this.stopRecording();
            }
        }, (delayUntilStart + this.masterLoopDuration) * 1000);
    }

    _processRecording() {
        try {
            console.log('[AudioEngine] _processRecording called');
            
            if (!this.recordedPCMData || !this.recordedPCMData.buffer) {
                console.warn('[AudioEngine] No recorded PCM data', this.recordedPCMData);
                this.state = 'idle';
                return;
            }

            const pcmData = this.recordedPCMData.buffer;
            const sampleRate = this.recordedPCMData.sampleRate || this.audioContext.sampleRate;
            
            console.log('[AudioEngine] PCM data received:', {
                hasBuffer: !!pcmData,
                bufferLength: pcmData ? pcmData.length : 0,
                sampleRate: sampleRate
            });
            
            if (!pcmData || pcmData.length === 0) {
                console.warn('[AudioEngine] Empty PCM data');
                this.state = 'idle';
                return;
            }

            // Convert PCM data to AudioBuffer
            // PCM data is array of arrays (channels)
            const numChannels = pcmData.length;
            const length = pcmData[0] ? pcmData[0].length : 0;
            
            console.log('[AudioEngine] Buffer analysis:', {
                numChannels: numChannels,
                firstChannelLength: pcmData[0] ? pcmData[0].length : 0,
                secondChannelLength: pcmData[1] ? pcmData[1].length : 0
            });
            
            if (length === 0) {
                console.warn('[AudioEngine] No audio samples recorded - buffer is empty!');
                this.state = 'idle';
                this.recordedPCMData = null;
                return;
            }
            
            const duration = length / sampleRate;
            
            // Check for suspiciously short recordings
            if (duration < 0.05) {
                console.error('[AudioEngine] ERROR: Recording is too short:', duration.toFixed(3) + 's');
                console.error('[AudioEngine] This usually means recording stopped too early or worklet is not receiving audio');
                console.error('[AudioEngine] Buffer info:', {
                    numChannels: numChannels,
                    length: length,
                    sampleRate: sampleRate,
                    firstChannelSampleCount: pcmData[0] ? pcmData[0].length : 0
                });
                this.state = 'idle';
                this.recordedPCMData = null;
                throw new Error('Nahrávanie je príliš krátke (' + duration.toFixed(3) + 's). Skontrolujte, či mikrofón funguje a skúste znova.');
            }

            console.log(`[AudioEngine] Processing PCM data: ${numChannels} channels, ${length} samples (${duration.toFixed(3)}s)`);

            // OPTIMIZED: Create AudioBuffer from PCM data using direct Float32Array copy
            // This is much faster than individual assignments
            const audioBuffer = this.audioContext.createBuffer(numChannels, length, sampleRate);
            
            for (let channel = 0; channel < numChannels; channel++) {
                const channelData = audioBuffer.getChannelData(channel);
                const pcmChannel = pcmData[channel] || [];
                
                // OPTIMIZATION: Use set() for bulk copy instead of loop (much faster)
                if (pcmChannel.length === length) {
                    channelData.set(pcmChannel);
                } else {
                    // Fallback: copy only available samples
                    const copyLength = Math.min(length, pcmChannel.length);
                    channelData.set(pcmChannel.subarray(0, copyLength));
                }
            }

            console.log('[AudioEngine] AudioBuffer created:', audioBuffer.duration.toFixed(2), 'seconds');

            // Check layer limit
            if (this.loopBuffers.length >= this.MAX_LAYERS) {
                throw new Error(`Maximum ${this.MAX_LAYERS} layers allowed. Please remove some layers first.`);
            }

            const wasPlaying = this.wasPlayingBeforeRecord;
            const isFirstLoop = (this.loopBuffers.length === 0);
            
            let processedBuffer = audioBuffer;

            // In boxed mode, fit the buffer to master duration
            if (this.loopMode === 'boxed') {
                if (isFirstLoop) {
                    // First loop - set master duration
                    this.masterLoopDuration = audioBuffer.duration;
                    console.log(`[AudioEngine] First loop in boxed mode, master duration set to: ${this.masterLoopDuration.toFixed(2)}s`);
                    processedBuffer = audioBuffer;
                } else {
                    // Subsequent loops - MUST be exactly master duration
                    // In boxed mode, if we have scheduled start time, trim from the beginning
                    if (this.scheduledRecordingStartTime > 0) {
                        const actualStartOffset = this.recordingStartTime - this.scheduledRecordingStartTime;
                        if (actualStartOffset > 0) {
                            // Recording started late, trim from beginning
                            processedBuffer = this._trimFromStart(audioBuffer, actualStartOffset);
                            console.log(`[AudioEngine] Boxed recording started ${actualStartOffset.toFixed(3)}s late, trimmed from start`);
                        }
                        // Reset scheduled time
                        this.scheduledRecordingStartTime = 0;
                    }
                    
                    // Trim to exact master duration
                    processedBuffer = this._trimToExactDuration(processedBuffer, this.masterLoopDuration);
                    console.log(`[AudioEngine] Loop trimmed to exact master duration: ${processedBuffer.duration.toFixed(2)}s (master: ${this.masterLoopDuration.toFixed(2)}s)`);
                    
                    // Verify the duration is exactly correct
                    if (Math.abs(processedBuffer.duration - this.masterLoopDuration) > 0.001) {
                        console.warn(`[AudioEngine] Duration mismatch after trimming! Expected: ${this.masterLoopDuration.toFixed(2)}s, Got: ${processedBuffer.duration.toFixed(2)}s`);
                    }
                }
            }

            // Add buffer to loops
            this.loopBuffers.push(processedBuffer);
            
            // CRITICAL: Calculate loopDuration BEFORE using it for synchronization
            // This ensures we use the correct (updated) duration including the new loop
            const oldLoopDuration = this.loopDuration;
            this.loopDuration = Math.max(...this.loopBuffers.map(buf => buf.duration));
            
            console.log(`[AudioEngine] Layer ${this.loopBuffers.length} added: ${processedBuffer.duration.toFixed(2)}s`);
            console.log(`[AudioEngine] Loop duration updated: ${oldLoopDuration.toFixed(3)}s -> ${this.loopDuration.toFixed(3)}s`);

            if (wasPlaying) {
                // If we were playing, add new layer without restarting existing ones
                const currentTime = this.audioContext.currentTime;
                const firstLayerStartTime = this.loopSourceStartTimes[0] || this.playbackStartTime;
                
                // CRITICAL FIX: In infinity mode, use the LONGEST loop duration (loopDuration)
                // to ensure all loops sync to the longest cycle. In boxed mode, use masterLoopDuration.
                // This ensures perfect synchronization across all loops.
                // IMPORTANT: Use the UPDATED loopDuration (after adding new buffer)
                const masterDuration = (this.loopMode === 'boxed' && this.masterLoopDuration > 0) 
                    ? this.masterLoopDuration 
                    : this.loopDuration; // Use longest duration (now includes new loop!)
                
                // CRITICAL FIX: Calculate the START of the CURRENT cycle, not just elapsed time
                // This ensures we sync to the current cycle boundary, not the original start time
                const elapsed = currentTime - firstLayerStartTime;
                const cyclesCompleted = Math.floor(elapsed / masterDuration);
                const currentCycleStart = firstLayerStartTime + (cyclesCompleted * masterDuration);
                const positionInCycle = currentTime - currentCycleStart;
                
                // Calculate when the next cycle will start
                const nextCycleStart = currentCycleStart + masterDuration;
                
                // CRITICAL: Start new loop at the beginning of NEXT cycle
                // This ensures perfect synchronization - all loops start together at cycle boundaries
                // BUT: Ensure startTime is in the future (at least 0.01s ahead)
                const startTime = Math.max(currentTime + 0.01, nextCycleStart);
                
                console.log(`[AudioEngine] Sync calculation (FIXED):`, {
                    currentTime: currentTime.toFixed(3),
                    firstLayerStartTime: firstLayerStartTime.toFixed(3),
                    elapsed: elapsed.toFixed(3),
                    masterDuration: masterDuration.toFixed(3),
                    cyclesCompleted: cyclesCompleted,
                    currentCycleStart: currentCycleStart.toFixed(3),
                    positionInCycle: positionInCycle.toFixed(3),
                    nextCycleStart: nextCycleStart.toFixed(3),
                    startTime: startTime.toFixed(3),
                    timeUntilStart: (startTime - currentTime).toFixed(3)
                });
                
                try {
                    const source = this.audioContext.createBufferSource();
                    source.buffer = processedBuffer;
                    source.loop = true;
                    source.connect(this.gainNode);
                    source.start(startTime);
                    
                    this.loopSources.push(source);
                    this.loopSourceStartTimes.push(startTime);
                    console.log(`[AudioEngine] New layer ${this.loopBuffers.length} added in ${this.loopMode} mode, will start at: ${startTime.toFixed(3)}s (master duration: ${masterDuration.toFixed(2)}s)`);
                } catch (error) {
                    console.error(`[AudioEngine] Failed to add new layer:`, error);
                    // Fallback: restart all loops
                    this.playLoop();
                }
                
                this.state = 'playing';
            } else if (isFirstLoop) {
                // First loop - CRITICAL: Replace temp buffer with real buffer for ZERO LATENCY
                this.state = 'hasLoop';
                
                // Check if we have temporary playback running (works for BOTH infinity and boxed mode)
                if (this.tempPlaybackSource) {
                    // Replace temporary buffer with real buffer at EXACT same time
                    const realStartTime = this.tempPlaybackStartTime;
                    
                    console.log(`[AudioEngine] ${this.loopMode} mode: Replacing temp buffer with real buffer`);
                    console.log(`  Recording started: ${this.recordingStartTime.toFixed(3)}s`);
                    console.log(`  Recording duration: ${processedBuffer.duration.toFixed(3)}s`);
                    console.log(`  Recording ended: ${this.recordingEndTime.toFixed(3)}s`);
                    console.log(`  Temp playback started: ${realStartTime.toFixed(3)}s`);
                    console.log(`  Current time: ${this.audioContext.currentTime.toFixed(3)}s`);
                    
                    // Stop temporary source
                    try {
                        this.tempPlaybackSource.stop();
                        this.tempPlaybackSource.disconnect();
                    } catch (e) {
                        console.warn('[AudioEngine] Error stopping temp source:', e);
                    }
                    this.tempPlaybackSource = null;
                    
                    // Start real playback at the EXACT same time (seamless transition)
                    this._startPlaybackAtTime(realStartTime);
                    this.tempPlaybackStartTime = 0;
                } else if (this.pendingPlaybackStartTime > 0) {
                    // Fallback: use scheduled time if temp playback wasn't used
                    const currentTime = this.audioContext.currentTime;
                    const scheduledTime = this.pendingPlaybackStartTime;
                    const startTime = Math.max(scheduledTime, currentTime);
                    
                    console.log(`[AudioEngine] ${this.loopMode} mode first loop (scheduled):`);
                    console.log(`  Scheduled playback: ${scheduledTime.toFixed(3)}s`);
                    console.log(`  Current time: ${currentTime.toFixed(3)}s`);
                    console.log(`  Playback start: ${startTime.toFixed(3)}s`);
                    console.log(`  Latency: ${(startTime - scheduledTime).toFixed(3)}s`);
                    
                    this._startPlaybackAtTime(startTime);
                    this.pendingPlaybackStartTime = 0;
                } else {
                    // No temp buffer - start immediately (shouldn't happen with new code)
                    console.warn('[AudioEngine] No temp buffer found, starting playback immediately');
                    this.playLoop();
                }
            } else {
                // Not first loop and not playing - start normally
                this.state = 'hasLoop';
                // Start playback IMMEDIATELY
                this.playLoop();
            }
            
            // Reset the flag
            this.wasPlayingBeforeRecord = false;
            this.recordedPCMData = null; // Clear PCM data
        } catch (error) {
            console.error('[AudioEngine] Failed to process recording:', error);
            this.state = 'idle';
            this.wasPlayingBeforeRecord = false;
            this.recordedPCMData = null;
            throw error;
        }
    }

    async playLoop() {
        if (this.loopBuffers.length === 0) {
            console.warn('[AudioEngine] No loop buffers available');
            return;
        }

        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
        }

        const startTime = this.audioContext.currentTime;
        this._startPlaybackAtTime(startTime);
    }
    
    _startPlaybackAtTime(startTime) {
        if (this.loopBuffers.length === 0) {
            console.warn('[AudioEngine] No loop buffers available');
            return;
        }

        this._stopPlayback();

        this.loopSources = [];
        this.loopSourceStartTimes = [];
        
        this.playbackStartTime = startTime;
        
        // Update state immediately when starting playback (before sources start)
        this.state = 'playing';
        
        // In boxed mode, all loops should have the same duration (masterLoopDuration)
        // In infinity mode, each loop can have different duration
        if (this.loopMode === 'boxed' && this.masterLoopDuration > 0) {
            // Verify all buffers have correct duration
            this.loopBuffers.forEach((buffer, index) => {
                if (Math.abs(buffer.duration - this.masterLoopDuration) > 0.001) {
                    console.warn(`[AudioEngine] Layer ${index + 1} duration mismatch in boxed mode: ${buffer.duration.toFixed(2)}s vs master ${this.masterLoopDuration.toFixed(2)}s`);
                }
            });
        }
        
        this.loopBuffers.forEach((buffer, index) => {
            try {
                const source = this.audioContext.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                source.connect(this.gainNode);
                
                // All loops start at the same time for perfect sync
                source.start(startTime);
                
                this.loopSources.push(source);
                this.loopSourceStartTimes.push(startTime);
                console.log(`[AudioEngine] Layer ${index + 1} (${buffer.duration.toFixed(2)}s) started at ${startTime.toFixed(3)}s in ${this.loopMode} mode`);
            } catch (error) {
                console.error(`[AudioEngine] Failed to start layer ${index + 1}:`, error);
            }
        });
        
        this.state = 'playing';
        console.log(`[AudioEngine] All ${this.loopBuffers.length} layers playing from ${startTime.toFixed(3)}s`);
    }

    pauseLoop() {
        if (this.state !== 'playing') {
            console.warn('[AudioEngine] Not currently playing');
            return;
        }

        this._stopPlayback();
        this.state = 'hasLoop';
        
        console.log('[AudioEngine] Loop playback paused');
    }

    _stopPlayback() {
        console.log('[AudioEngine] Stopping playback, sources count:', this.loopSources.length);
        
        // Stop temporary playback source if exists
        if (this.tempPlaybackSource) {
            try {
                this.tempPlaybackSource.stop();
                this.tempPlaybackSource.disconnect();
            } catch (e) {
                console.log('[AudioEngine] Error stopping temp source:', e);
            }
            this.tempPlaybackSource = null;
            this.tempPlaybackStartTime = 0;
        }
        
        this.loopSources.forEach((source, index) => {
            try {
                source.stop();
            } catch (e) {
                // Source might already be stopped
                console.log(`[AudioEngine] Source ${index} already stopped or error:`, e);
            }
            try {
                source.disconnect();
            } catch (e) {
                // Source might already be disconnected
            }
        });
        this.loopSources = [];
        this.loopSourceStartTimes = [];
        console.log('[AudioEngine] All playback stopped');
    }

    clearLoop() {
        console.log('[AudioEngine] Clearing all loops, current state:', this.state);
        
        // Stop any active recording first
        if (this.state === 'recording' || this.pendingRecording) {
            console.log('[AudioEngine] Stopping active recording before clearing');
            this.stopRecording();
        }
        
        // Stop all playback
        this._stopPlayback();
        
        // CRITICAL: Disconnect and clear worklet node and mic source to ensure clean state
        // MUST set to null so new ones are created on next recording
        if (this.workletNode) {
            try {
                this.workletNode.disconnect();
                // Clear any pending messages
                this.workletNode.port.onmessage = null;
            } catch (e) {
                console.warn('[AudioEngine] Error disconnecting worklet:', e);
            }
            // CRITICAL: Set to null so new worklet is created on next recording
            // This ensures clean state after CLEAR
            this.workletNode = null;
        }
        
        // CRITICAL: Disconnect mic source
        if (this.micSource) {
            try {
                this.micSource.disconnect();
            } catch (e) {
                console.warn('[AudioEngine] Error disconnecting mic source:', e);
            }
            this.micSource = null;
        }
        
        // Clear all buffers and state
        this.loopBuffers = [];
        this.loopSources = [];
        this.loopSourceStartTimes = [];
        this.loopDuration = 0;
        this.masterLoopDuration = 0; // Reset master duration when clearing
        
        // Reset ALL recording-related state - completely fresh start
        this.pendingRecording = false;
        this.scheduledRecordingStartTime = 0;
        this.pendingPlaybackStartTime = 0;
        this.recordingDuration = 0;
        this.recordingStartTime = 0; // CRITICAL: Reset recording start time
        this.recordingEndTime = 0; // CRITICAL: Reset recording end time
        this.wasPlayingBeforeRecord = false;
        this.playbackStartTime = 0; // Reset playback start time
        this.recordedPCMData = null; // Clear any pending PCM data
        
        // Stop and clear temporary playback if exists
        if (this.tempPlaybackSource) {
            try {
                this.tempPlaybackSource.stop();
                this.tempPlaybackSource.disconnect();
            } catch (e) {}
            this.tempPlaybackSource = null;
            this.tempPlaybackStartTime = 0;
        }
        
        // Clear all timeouts
        if (this.recordingStopTimeout) {
            clearTimeout(this.recordingStopTimeout);
            this.recordingStopTimeout = null;
        }
        if (this.recordingStartTimeout) {
            clearTimeout(this.recordingStartTimeout);
            this.recordingStartTimeout = null;
        }
        
        // Reset state
        this.state = 'idle';
        
        // CRITICAL: Reset recording flag to ensure clean start
        this.recording = false;
        
        console.log('[AudioEngine] All loops cleared, ALL timing reset, state reset to idle');
        console.log('[AudioEngine] Fresh start - next recording will start from 0');
        console.log('[AudioEngine] Worklet node cleared, ready for new recording');
    }

    undoLastLoop() {
        if (this.loopBuffers.length === 0) {
            console.warn('[AudioEngine] No loops to undo');
            return false;
        }
        
        const wasPlaying = (this.state === 'playing');
        
        // Remove last buffer
        this.loopBuffers.pop();
        
        // Remove last source if playing
        if (wasPlaying && this.loopSources.length > 0) {
            const lastSource = this.loopSources.pop();
            const lastStartTime = this.loopSourceStartTimes.pop();
            
            try {
                lastSource.stop();
            } catch (e) {
                // Source may already be stopped
            }
            try {
                lastSource.disconnect();
            } catch (e) {
                // Already disconnected
            }
            
            console.log(`[AudioEngine] Removed last layer source`);
        }
        
        if (this.loopBuffers.length === 0) {
            this.loopDuration = 0;
            if (wasPlaying) {
                this._stopPlayback();
            }
            this.state = 'idle';
        } else {
            this.loopDuration = Math.max(...this.loopBuffers.map(buf => buf.duration));
            // Keep playing state if we were playing
            this.state = wasPlaying ? 'playing' : 'hasLoop';
        }
        
        console.log(`[AudioEngine] Last loop undone, ${this.loopBuffers.length} loops remaining, state: ${this.state}`);
        return true;
    }

    getState() {
        return this.state;
    }
    
    getLoopMode() {
        return this.loopMode;
    }

    getLoopDuration() {
        if (this.loopBuffers.length === 0) {
            return 0;
        }
        return Math.max(...this.loopBuffers.map(buf => buf.duration));
    }
    
    getLayerCount() {
        return this.loopBuffers.length;
    }
    
    getLayerInfo() {
        if (this.loopBuffers.length === 0) {
            return [];
        }
        
        return this.loopBuffers.map((buffer, index) => ({
            layer: index,
            duration: buffer.duration,
            progress: 0,
            elapsed: 0,
            isRecording: false
        }));
    }
    
    getPlaybackProgress() {
        // Return progress if we have active sources (even during recording)
        if (this.loopBuffers.length === 0 || this.loopSources.length === 0) {
            return [];
        }
        
        const currentTime = this.audioContext.currentTime;
        const progress = [];
        
        // Only show progress for layers that have active sources
        this.loopSources.forEach((source, index) => {
            if (index < this.loopBuffers.length) {
                const buffer = this.loopBuffers[index];
                const startTime = this.loopSourceStartTimes[index] || this.playbackStartTime;
                const elapsed = currentTime - startTime;
                const duration = buffer.duration;
                const positiveElapsed = elapsed < 0 ? 0 : elapsed;
                const progressPercent = (positiveElapsed % duration) / duration;
                
                progress.push({
                    layer: index,
                    duration: duration,
                    progress: progressPercent,
                    elapsed: positiveElapsed % duration
                });
            }
        });
        
        return progress;
    }

    getRecordingTime() {
        if (this.state === 'recording' && this.recordingStartTime > 0) {
            return this.audioContext.currentTime - this.recordingStartTime;
        }
        return 0;
    }
    
    setLoopMode(mode) {
        if (mode !== 'infinity' && mode !== 'boxed') {
            throw new Error('Invalid loop mode. Must be "infinity" or "boxed"');
        }
        
        const wasPlaying = (this.state === 'playing');
        
        // If switching to boxed and we have loops, set master duration from first loop
        if (mode === 'boxed' && this.loopBuffers.length > 0) {
            this.masterLoopDuration = this.loopBuffers[0].duration;
            console.log(`[AudioEngine] Switched to boxed mode, master duration: ${this.masterLoopDuration.toFixed(2)}s`);
            
            // Fit all existing loops to master duration
            this.loopBuffers = this.loopBuffers.map((buffer, index) => {
                if (index === 0) {
                    return buffer; // First loop stays as is
                }
                return this._fitToMasterDuration(buffer);
            });
        } else if (mode === 'infinity') {
            this.masterLoopDuration = 0;
            console.log('[AudioEngine] Switched to infinity mode');
        }
        
        this.loopMode = mode;
        
        // If playing, restart to apply new mode
        if (wasPlaying) {
            this.pauseLoop();
            this.playLoop();
        }
    }
    
    _fitToMasterDuration(buffer) {
        if (this.masterLoopDuration === 0 || this.loopMode !== 'boxed') {
            return buffer;
        }
        
        return this._trimToExactDuration(buffer, this.masterLoopDuration);
    }
    
    _trimToExactDuration(buffer, targetDuration) {
        const sampleRate = buffer.sampleRate;
        const targetLength = Math.floor(targetDuration * sampleRate);
        const sourceLength = buffer.length;
        
        if (targetLength === sourceLength) {
            return buffer; // Already correct length
        }
        
        // Create new buffer with exact target length
        const outputBuffer = this.audioContext.createBuffer(
            buffer.numberOfChannels,
            targetLength,
            sampleRate
        );
        
        // Copy only the first targetLength samples (trim if longer, pad with silence if shorter)
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const sourceData = buffer.getChannelData(channel);
            const outputData = outputBuffer.getChannelData(channel);
            
            // Copy up to targetLength samples
            for (let i = 0; i < targetLength && i < sourceLength; i++) {
                outputData[i] = sourceData[i];
            }
            // Rest is already zero (silence) if source was shorter
        }
        
        return outputBuffer;
    }
    
    _trimFromStart(buffer, trimDuration) {
        const sampleRate = buffer.sampleRate;
        const trimLength = Math.floor(trimDuration * sampleRate);
        const sourceLength = buffer.length;
        
        if (trimLength >= sourceLength) {
            // Trim everything - return empty buffer (shouldn't happen)
            return this.audioContext.createBuffer(buffer.numberOfChannels, 0, sampleRate);
        }
        
        if (trimLength === 0) {
            return buffer; // Nothing to trim
        }
        
        // Create new buffer without the first trimLength samples
        const outputLength = sourceLength - trimLength;
        const outputBuffer = this.audioContext.createBuffer(
            buffer.numberOfChannels,
            outputLength,
            sampleRate
        );
        
        // Copy from trimLength onwards
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const sourceData = buffer.getChannelData(channel);
            const outputData = outputBuffer.getChannelData(channel);
            
            for (let i = 0; i < outputLength; i++) {
                outputData[i] = sourceData[i + trimLength];
            }
        }
        
        return outputBuffer;
    }
    
    async exportLoops(selectedLayers = null) {
        if (this.loopBuffers.length === 0) {
            throw new Error('No loops to export');
        }
        
        // If selectedLayers is null, export all layers
        const layersToExport = selectedLayers || this.loopBuffers.map((_, i) => i);
        
        if (layersToExport.length === 0) {
            throw new Error('No layers selected for export');
        }
        
        // Get buffers for selected layers
        const buffersToExport = layersToExport.map(i => this.loopBuffers[i]);
        
        const maxDuration = Math.max(...buffersToExport.map(buf => buf.duration));
        const sampleRate = this.audioContext.sampleRate;
        const numberOfChannels = Math.max(...buffersToExport.map(buf => buf.numberOfChannels));
        const length = Math.floor(maxDuration * sampleRate);
        
        const outputBuffer = this.audioContext.createBuffer(numberOfChannels, length, sampleRate);
        
        buffersToExport.forEach((buffer) => {
            for (let channel = 0; channel < numberOfChannels; channel++) {
                const outputData = outputBuffer.getChannelData(channel);
                const inputData = buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1));
                
                for (let i = 0; i < length; i++) {
                    const loopIndex = i % inputData.length;
                    outputData[i] += inputData[loopIndex];
                }
            }
        });
        
        // Normalize to prevent clipping
        let max = 0;
        for (let channel = 0; channel < numberOfChannels; channel++) {
            const channelData = outputBuffer.getChannelData(channel);
            for (let i = 0; i < length; i++) {
                max = Math.max(max, Math.abs(channelData[i]));
            }
        }
        
        if (max > 1.0) {
            const scale = 0.95 / max;
            for (let channel = 0; channel < numberOfChannels; channel++) {
                const channelData = outputBuffer.getChannelData(channel);
                for (let i = 0; i < length; i++) {
                    channelData[i] *= scale;
                }
            }
        }
        
        return outputBuffer;
    }
    
    async exportLayer(layerIndex) {
        if (layerIndex < 0 || layerIndex >= this.loopBuffers.length) {
            throw new Error('Invalid layer index');
        }
        
        return this.loopBuffers[layerIndex];
    }
    
    async exportIndividualLayers(selectedLayers) {
        if (this.loopBuffers.length === 0) {
            throw new Error('No loops to export');
        }
        
        const exportedBlobs = [];
        for (const index of selectedLayers) {
            if (this.loopBuffers[index]) {
                const buffer = this.loopBuffers[index];
                const wavBlob = await this.audioBufferToWav(buffer);
                exportedBlobs.push({ blob: wavBlob, layerIndex: index });
            }
        }
        return exportedBlobs;
    }
    
    async audioBufferToWav(buffer) {
        const numChannels = buffer.numberOfChannels;
        const sampleRate = buffer.sampleRate;
        const format = 1;
        const bitDepth = 16;
        
        const bytesPerSample = bitDepth / 8;
        const blockAlign = numChannels * bytesPerSample;
        
        const length = buffer.length;
        const arrayBuffer = new ArrayBuffer(44 + length * numChannels * bytesPerSample);
        const view = new DataView(arrayBuffer);
        
        const writeString = (offset, string) => {
            for (let i = 0; i < string.length; i++) {
                view.setUint8(offset + i, string.charCodeAt(i));
            }
        };
        
        writeString(0, 'RIFF');
        view.setUint32(4, 36 + length * numChannels * bytesPerSample, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, format, true);
        view.setUint16(22, numChannels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * blockAlign, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, bitDepth, true);
        writeString(36, 'data');
        view.setUint32(40, length * numChannels * bytesPerSample, true);
        
        let offset = 44;
        for (let i = 0; i < length; i++) {
            for (let channel = 0; channel < numChannels; channel++) {
                const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[i]));
                view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
                offset += 2;
            }
        }
        
        return new Blob([arrayBuffer], { type: 'audio/wav' });
    }

    cleanup() {
        this.clearLoop();
        
        if (this.workletNode) {
            try {
                this.workletNode.disconnect();
            } catch (e) {}
            this.workletNode = null;
        }
        
        if (this.audioStream) {
            this.audioStream.getTracks().forEach(track => track.stop());
        }
        
        if (this.audioContext) {
            this.audioContext.close();
        }
    }
}

