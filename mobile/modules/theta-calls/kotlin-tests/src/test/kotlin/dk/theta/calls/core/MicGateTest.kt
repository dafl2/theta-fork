package dk.theta.calls.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** RF3 / A2: while the foreground service is refused, the mic stays unpublished; it goes out once the service is up. */
class MicGateTest {
    @Test
    fun blockedSwallowsPublishTrue() {
        val g = MicGate()
        g.blocked = true
        assertNull(g.filter(Effect.PublishMic(true)))
        assertEquals(Effect.PublishCamera(true), g.filter(Effect.PublishCamera(true)), "only the mic is gated")
        g.blocked = false
        assertEquals(Effect.PublishMic(true), g.filter(Effect.PublishMic(true)))
    }

    @Test
    fun publishFalsePasses() {
        val g = MicGate()
        g.blocked = true
        assertEquals(Effect.PublishMic(false), g.filter(Effect.PublishMic(false)))
    }

    @Test
    fun unblockRepublishesOnce() {
        val g = MicGate()
        g.blocked = true
        assertNull(g.filter(Effect.PublishMic(true)))
        assertEquals(Effect.PublishMic(true), g.unblock(micOn = true, published = true))
        assertEquals(false, g.blocked)
        assertNull(g.unblock(micOn = true, published = true), "once")
        // Muted meanwhile: nothing to send.
        val m = MicGate()
        m.blocked = true
        assertNull(m.unblock(micOn = false, published = true))
    }

    @Test
    fun unblockBeforePublishIsNothing() {
        val g = MicGate()
        g.blocked = true
        assertNull(g.unblock(micOn = true, published = false))
        assertEquals(false, g.blocked)
    }
}
