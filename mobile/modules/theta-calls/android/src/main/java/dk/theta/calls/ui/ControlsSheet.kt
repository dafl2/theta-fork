@file:OptIn(ExperimentalMaterial3Api::class)

package dk.theta.calls.ui

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.BottomSheetScaffold
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetState
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetScaffoldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/**
 * The sheet's own state (appendix §3.2): starts PartiallyExpanded (Hidden for a screen that opens on a call
 * already over); 56 dp / 125 dp/s; [confirm] guards Hidden and Expanded.
 */
@Composable
fun rememberControlsSheetState(hidden: Boolean, confirm: (SheetValue) -> Boolean): SheetState {
    val density = LocalDensity.current
    return remember(density) {
        SheetState(
            skipPartiallyExpanded = false,
            positionalThreshold = { with(density) { 56.dp.toPx() } },
            velocityThreshold = { with(density) { 125.dp.toPx() } },
            initialValue = if (hidden) SheetValue.Hidden else SheetValue.PartiallyExpanded,
            confirmValueChange = confirm,
            skipHiddenState = false,
        )
    }
}

/**
 * The controls (appendix §3.2, §3.4): an M3 bottom sheet scaffold with its own handle, at most 540 dp wide.
 * Peek is the measured content (handle 22 + 9 + the row + 16 + the navigation bar), 88 dp until measured.
 * [content] gets the bottom padding it should keep clear, following the sheet by spring(1, 1500).
 */
@Composable
fun ControlsSheet(state: SheetState, row: @Composable RowScope.() -> Unit, content: @Composable (bottom: Dp) -> Unit) {
    val density = LocalDensity.current
    var peek by remember { mutableStateOf(88.dp) }
    val bottom by animateDpAsState(
        if (state.targetValue == SheetValue.Hidden) 0.dp else peek,
        spring(dampingRatio = 1f, stiffness = 1500f),
        label = "contentBottom",
    )
    BottomSheetScaffold(
        scaffoldState = rememberBottomSheetScaffoldState(bottomSheetState = state),
        sheetPeekHeight = peek,
        sheetMaxWidth = 540.dp,
        sheetContainerColor = CallColors.Sheet,
        sheetContentColor = Color.White,
        sheetDragHandle = null,
        containerColor = Color.Black,
        contentColor = Color.White,
        sheetContent = {
            Column(Modifier.fillMaxWidth().onSizeChanged { peek = with(density) { it.height.toDp() } }) {
                Box(Modifier.fillMaxWidth().height(22.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(32.dp, 4.dp).background(Color.White.copy(alpha = 0.4f), RoundedCornerShape(2.dp)))
                }
                Column(Modifier.padding(top = 9.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                        horizontalArrangement = SpaceBetweenUpTo(20.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        content = row,
                    )
                }
                Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
            }
        },
    ) { content(bottom) }
}

/** Space between the buttons, but never more than [max]: the row stays together in the middle on a wide screen. */
private class SpaceBetweenUpTo(private val max: Dp) : Arrangement.Horizontal {
    override val spacing: Dp get() = 0.dp

    override fun Density.arrange(totalSize: Int, sizes: IntArray, layoutDirection: LayoutDirection, outPositions: IntArray) {
        val n = sizes.size
        if (n == 0) return
        val used = sizes.sum()
        val gap = if (n > 1) minOf(max.roundToPx(), (totalSize - used) / (n - 1)).coerceAtLeast(0) else 0
        var x = (totalSize - used - gap * (n - 1)) / 2
        for (i in 0 until n) {
            outPositions[i] = if (layoutDirection == LayoutDirection.Ltr) x else totalSize - x - sizes[i]
            x += sizes[i] + gap
        }
    }
}
