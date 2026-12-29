package org.opengrind.security

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock

class FaceDownController(
	context: Context,
	private val onFaceDown: () -> Unit,
) : SensorEventListener {
	private val sensorManager = context.applicationContext.getSystemService(SensorManager::class.java)
	// Prefer raw accelerometer (no fusion-filter lag) for crisp foreground flip response;
	// strictly unregistered in onPause/onStop/onDestroy.
	private val sensor: Sensor? =
		sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
			?: sensorManager?.getDefaultSensor(Sensor.TYPE_GRAVITY)
	private val fallbackSensor: Sensor? =
		sensorManager?.getDefaultSensor(Sensor.TYPE_GRAVITY)
	private val detector = FaceDownDetector()
	private var registered = false

	val sensorAvailable: Boolean get() = sensor != null || fallbackSensor != null

	@Synchronized
	fun start() {
		if (registered) return
		val mgr = sensorManager ?: return
		val target = sensor ?: fallbackSensor ?: return
		detector.reset()
		registered = mgr.registerListener(this, target, SensorManager.SENSOR_DELAY_GAME)
		if (!registered && fallbackSensor != null && target !== fallbackSensor) {
			registered = mgr.registerListener(this, fallbackSensor, SensorManager.SENSOR_DELAY_GAME)
		}
	}

	@Synchronized
	fun stop() {
		if (!registered) return
		sensorManager?.unregisterListener(this)
		registered = false
		detector.reset()
	}

	override fun onSensorChanged(event: SensorEvent) {
		if (event.values.size < 3) return
		val triggered = detector.onSample(
			x = event.values[0],
			y = event.values[1],
			z = event.values[2],
			timestampMs = SystemClock.elapsedRealtime(),
		)
		if (triggered) {
			onFaceDown()
		}
	}

	override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}
