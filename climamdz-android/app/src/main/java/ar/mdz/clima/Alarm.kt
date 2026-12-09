package ar.mdz.clima

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator

/**
 * Alerta fuerte: notificación de pantalla completa + sonido por el canal de ALARMA + vibración.
 *
 * Patrón: suena y vibra 5 s, pausa 20 s, y repite hasta que la persona la lea o la abra
 * (botón Detener, tocar la notificación, deslizarla, abrir la app). Tope de seguridad: 1 hora.
 */
object Alarm {
    const val CH_ALERT = "alertas_v2"
    private const val CH_ALERT_OLD = "alertas_urgentes"
    const val CH_MON = "vigilancia"
    const val CH_STATUS = "estado_conexion"

    const val BUZZ_MS = 5000L
    const val PAUSE_MS = 20000L
    private const val MAX_MS = 60L * 60L * 1000L

    private var player: MediaPlayer? = null
    private var preview: MediaPlayer? = null
    private var appCtx: Context? = null
    private var ringLock: PowerManager.WakeLock? = null
    private var wantSound = false
    private var wantVib = false
    private var curType = ""
    private var voiceMsg: String? = null

    @Volatile
    private var ringing = false
    private val handler = Handler(Looper.getMainLooper())
    private val buzzOn = Runnable { buzzStart() }
    private val buzzOff = Runnable { buzzStop() }
    private val giveUp = Runnable { silence() }
    private val previewOff = Runnable { stopPreview() }

    fun isRinging(): Boolean = ringing

    fun ensureChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)

        val mon = NotificationChannel(CH_MON, "Vigilancia en segundo plano", NotificationManager.IMPORTANCE_LOW)
        mon.setShowBadge(false)
        nm.createNotificationChannel(mon)

        val st = NotificationChannel(CH_STATUS, "Estado de la conexión", NotificationManager.IMPORTANCE_DEFAULT)
        st.description = "Avisa si la app dejó de poder revisar el clima (sin internet, etc.)"
        nm.createNotificationChannel(st)

        // El canal viejo vibraba por su cuenta: se reemplaza para que la vibración la controle la alarma (5 s / 20 s)
        if (nm.getNotificationChannel(CH_ALERT_OLD) != null) nm.deleteNotificationChannel(CH_ALERT_OLD)

        val existing = nm.getNotificationChannel(CH_ALERT)
        if (existing != null && nm.isNotificationPolicyAccessGranted && !existing.canBypassDnd()) {
            nm.deleteNotificationChannel(CH_ALERT)
        }
        if (nm.getNotificationChannel(CH_ALERT) == null) {
            val ch = NotificationChannel(CH_ALERT, "Alertas de clima y sismos", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "Avisos urgentes de tormenta, granizo, viento, Zonda y sismos"
            ch.enableVibration(false)
            ch.setSound(null, null)
            ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            ch.setBypassDnd(true)
            nm.createNotificationChannel(ch)
        }
    }

    private fun black(s: String) = android.text.SpannableString(s).apply {
        setSpan(android.text.style.ForegroundColorSpan(0xFF000000.toInt()), 0, length, 0)
    }

    /** Placa amarilla de la notificación. */
    private fun plate(c: android.content.Context, title: String, text: String, lines: Int) =
        android.widget.RemoteViews(c.packageName, R.layout.notif_alert).apply {
            setTextViewText(R.id.na_title, black(title))
            setTextViewText(R.id.na_text, black(text))
            setTextColor(R.id.na_title, 0xFF000000.toInt())
            setTextColor(R.id.na_text, 0xFF000000.toInt())
            setInt(R.id.na_text, "setMaxLines", lines)
        }

    fun fire(ctx: Context, id: Int, title: String, body: String, type: String, sound: Boolean, vibrate: Boolean) {
        val app = ctx.applicationContext
        appCtx = app
        ensureChannels(app)
        val nm = app.getSystemService(NotificationManager::class.java)
        val pf = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        val alertIntent = Intent(app, AlertActivity::class.java)
        alertIntent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        alertIntent.putExtra("title", title)
        alertIntent.putExtra("body", body)
        alertIntent.putExtra("type", type)
        val fullPi = PendingIntent.getActivity(app, id, alertIntent, pf)

        val openIntent = Intent(app, MainActivity::class.java)
        openIntent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        openIntent.putExtra("alert", type)
        val openPi = PendingIntent.getActivity(app, id + 1000, openIntent, pf)

        val stopPi = PendingIntent.getBroadcast(app, 1, Intent(app, StopReceiver::class.java), pf)
        val dialPi = PendingIntent.getActivity(app, 2, Intent(Intent.ACTION_DIAL, Uri.parse("tel:911")), pf)

        val first = body.lines().firstOrNull() ?: ""
        val n = Notification.Builder(app, CH_ALERT)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title)
            .setContentText(first)
            .setStyle(Notification.DecoratedCustomViewStyle())
            .setCustomContentView(plate(app, title, first, 1))
            .setCustomHeadsUpContentView(plate(app, title, first, 2))
            .setCustomBigContentView(plate(app, title, body, 9))
            .setColor(0xFFFFD60A.toInt())
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(openPi)
            .setDeleteIntent(stopPi) // deslizarla = "la leí": corta la alarma
            .apply { if (type != "quake") setTimeoutAfter(10L * 60L * 1000L) } // se borra sola a los 10 min (sismos no)
            .apply { if (type == "quake") setFullScreenIntent(fullPi, true) } // solo el sismo abre pantalla completa
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Detener", stopPi)
            .addAction(android.R.drawable.ic_menu_call, "Llamar 911", dialPi)
            .build()
        nm.notify(id, n)

        Hist.add(app, title, body, type)
        startAlarm(app, sound, vibrate, type)
        if (Voice.enabled(app)) {
            val say = Voice.clean(title + ". " + body.replace("\uD83D\uDC49", " Qué hacer:").replace("\n", " ")).take(360)
            voiceMsg = say
            if (!ringing) Voice.speak(app, say, true)
        }
        wakeScreen(app)
    }

    // ---------- tono elegido ----------
    /** Ya no se pueden subir tonos propios: siempre se usa la alarma predeterminada del sistema. */
    fun toneUri(ctx: Context): Uri? = defaultUri()

    private fun defaultUri(): Uri? =
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

    fun toneName(ctx: Context): String = "Tono de alarma predeterminado"

    fun saveTone(ctx: Context, uri: Uri?, name: String?) {
        val e = Store.p(ctx).edit()
        if (uri == null) {
            e.remove("tone_uri").remove("tone_name")
        } else {
            e.putString("tone_uri", uri.toString()).putString("tone_name", name ?: "Tono elegido")
        }
        e.apply()
    }

    private fun alarmAttrs(): AudioAttributes =
        AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

    fun ownOn(ctx: Context): Boolean = Store.p(ctx).getBoolean("own_sounds", true)

    private fun rawFor(type: String): String? = when (type) {
        "stormStrong", "stormApproach" -> "snd_trueno"
        "stormWeak", "rainSoon" -> "snd_lluvia"
        "wind", "zonda" -> "snd_viento"
        "hail" -> "snd_granizo"
        "quake" -> "snd_sismo"
        "frost" -> "snd_helada"
        else -> null
    }

    /** Qué suena para cada tipo de alerta: "app" (sonido propio), "mine" (el tono que elegiste) o "system" (alarma del sistema). */
    fun soundPref(ctx: Context, type: String): String =
        if ((Store.p(ctx).getString("snd_" + type, "app") ?: "app") == "system") "system" else "app"

    private fun makePlayer(app: Context, loop: Boolean, type: String = ""): MediaPlayer? {
        val choice = if (type.isEmpty()) "system" else soundPref(app, type)
        val name = rawFor(type)
        if (choice == "app" && name != null) {
            val id = app.resources.getIdentifier(name, "raw", app.packageName)
            if (id != 0) {
                try {
                    val afd = app.resources.openRawResourceFd(id)
                    val mp = MediaPlayer()
                    mp.setAudioAttributes(alarmAttrs())
                    mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                    afd.close()
                    mp.isLooping = loop
                    mp.prepare()
                    return mp
                } catch (e: Exception) {
                }
            }
        }
        val chosen = if (choice == "system") defaultUri() else toneUri(app)
        val candidates = listOfNotNull(chosen, defaultUri()).distinct()
        for (uri in candidates) {
            try {
                val mp = MediaPlayer()
                mp.setAudioAttributes(alarmAttrs())
                mp.setDataSource(app, uri)
                mp.isLooping = loop
                mp.prepare()
                return mp
            } catch (e: Exception) {
            }
        }
        return null
    }

    /** Suena unos segundos para que se oiga el tono elegido. */
    fun playPreview(ctx: Context, type: String = "") {
        val app = ctx.applicationContext
        stopPreview()
        try {
            val am = app.getSystemService(AudioManager::class.java)
            val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            val cur = am.getStreamVolume(AudioManager.STREAM_ALARM)
            if (cur < max / 2) am.setStreamVolume(AudioManager.STREAM_ALARM, (max * 0.6).toInt().coerceAtLeast(1), 0)
        } catch (e: Exception) {
        }
        val mp = makePlayer(app, true, type) ?: return
        mp.start()
        preview = mp
        handler.postDelayed(previewOff, 5000L)
    }

    private fun stopPreview() {
        handler.removeCallbacks(previewOff)
        try {
            preview?.stop()
        } catch (e: Exception) {
        }
        try {
            preview?.release()
        } catch (e: Exception) {
        }
        preview = null
    }

    // ---------- ciclo 5 s sí / 20 s no ----------
    private fun startAlarm(app: Context, sound: Boolean, vibrate: Boolean, type: String) {
        silence()
        curType = type
        if (!sound && !vibrate) return
        appCtx = app
        wantSound = sound
        wantVib = vibrate
        ringing = true
        stopPreview()
        // Con la pantalla apagada el CPU puede dormirse y los temporizadores atrasarse: se mantiene despierto mientras suena
        try {
            val pm = app.getSystemService(PowerManager::class.java)
            val l = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "clima:alarma")
            l.acquire(MAX_MS + 60000L)
            ringLock = l
        } catch (e: Exception) {
        }
        if (sound) {
            try {
                val am = app.getSystemService(AudioManager::class.java)
                val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
                val vol = (max * 0.9).toInt()
                am.setStreamVolume(AudioManager.STREAM_ALARM, if (vol < 1) 1 else vol, 0)
            } catch (e: Exception) {
            }
        }
        handler.postDelayed(giveUp, MAX_MS)
        buzzStart()
    }

    private fun buzzStart() {
        if (!ringing) return
        val app = appCtx ?: return
        if (wantSound) {
            stopSound()
            val mp = makePlayer(app, true, curType)
            if (mp != null) {
                try {
                    mp.start()
                    player = mp
                } catch (e: Exception) {
                    try {
                        mp.release()
                    } catch (x: Exception) {
                    }
                }
            }
        }
        if (wantVib) {
            try {
                val v = app.getSystemService(Vibrator::class.java)
                v.vibrate(VibrationEffect.createOneShot(BUZZ_MS, VibrationEffect.DEFAULT_AMPLITUDE), alarmAttrs())
            } catch (e: Exception) {
            }
        }
        handler.postDelayed(buzzOff, BUZZ_MS)
    }

    private fun buzzStop() {
        if (!ringing) return
        stopSound()
        stopVib()
        val vm = voiceMsg
        val ac = appCtx
        if (vm != null && ac != null) Voice.speak(ac, vm, true)
        handler.postDelayed(buzzOn, PAUSE_MS)
    }

    private fun stopSound() {
        try {
            player?.stop()
        } catch (e: Exception) {
        }
        try {
            player?.release()
        } catch (e: Exception) {
        }
        player = null
    }

    private fun stopVib() {
        try {
            appCtx?.getSystemService(Vibrator::class.java)?.cancel()
        } catch (e: Exception) {
        }
    }

    private fun wakeScreen(app: Context) {
        try {
            val pm = app.getSystemService(PowerManager::class.java)
            val wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "clima:pantalla"
            )
            wl.acquire(10000L)
        } catch (e: Exception) {
        }
    }

    /** Corta sonido y vibración y el ciclo. */
    fun silence() {
        ringing = false
        voiceMsg = null
        Voice.stop()
        handler.removeCallbacks(buzzOn)
        handler.removeCallbacks(buzzOff)
        handler.removeCallbacks(giveUp)
        stopSound()
        stopVib()
        try {
            val l = ringLock
            if (l != null && l.isHeld) l.release()
        } catch (e: Exception) {
        }
        ringLock = null
    }

    /** "Leída / abierta": corta todo y borra las notificaciones de alerta (menos las de estado). */
    fun stop(ctx: Context) {
        appCtx = ctx.applicationContext
        silence()
        stopPreview()
        try {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            for (sn in nm.activeNotifications) {
                if (sn.id != 1 && sn.id != Health.NOTIF_ID) nm.cancel(sn.id)
            }
        } catch (e: Exception) {
        }
    }
}
