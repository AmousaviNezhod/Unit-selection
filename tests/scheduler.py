"""Run with Python 3, Playwright and Chromium: python tests/scheduler.py."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread
import unittest

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Scheduler(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[1]
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=root))
        Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=which('chromium'))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.errors = []
        t = self.page = self.browser.new_page(
            viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
            reduced_motion='reduce')
        t.set_default_timeout(4000)
        t.on('pageerror', lambda e: self.errors.append(str(e)))
        t.route('https://**', lambda r: r.abort())  # also exercise the no-GSAP fallback
        t.goto(f'http://127.0.0.1:{self.server.server_port}/?nomodal')
        t.wait_for_selector('.schedule-tabs-trigger')

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors, [])

    def test_mobile_selection_and_paging(self):
        t = self.page
        self.assertEqual(t.locator('.course-result').count(), 0)
        t.tap('#startPicking')
        t.eval_on_selector('#resultsList', 'e=>e.scrollTop=e.scrollHeight')
        t.wait_for_function('document.querySelectorAll("#resultsList .course-result").length > COURSE_BATCH')
        t.locator('#resultsList .btn-add-course:enabled').nth(25).tap()
        pos = t.eval_on_selector('#resultsList', 'e=>e.scrollTop')
        self.assertGreater(pos, 0)
        t.tap('#viewBtnSchedule')
        self.assertGreater(t.locator('.agenda-session').count(), 0)
        t.tap('#viewBtnCourses')
        self.assertEqual(t.eval_on_selector('#resultsList', 'e=>e.scrollTop'), pos)
        t.tap('#btnUndoM')
        self.assertEqual(t.evaluate('state.selectedCourses.length'), 0)
        t.tap('#btnRedoM')
        self.assertEqual(t.locator('.selected-card').count(), 1)
        t.evaluate('renderCatalogue(elements.resultsList, getListCourses().slice(0, 10))')
        t.eval_on_selector('#resultsList', 'e=>e.scrollTop=e.scrollHeight')
        last = t.locator('#resultsList .course-result').last.bounding_box()
        self.assertLess(last['y'] + last['height'], t.locator('#viewDock').bounding_box()['y'])
        t.tap('#quickAvailable')
        self.assertTrue(t.evaluate('state.filters.onlyAvailable'))
        t.fill('#searchInput', '۳۱۲۰۱۱')
        t.wait_for_function('document.querySelectorAll("#resultsList .course-result").length === 1')
        t.tap('#viewBtnSchedule')
        t.tap('#btnFitTable')
        t.tap('#btnFitClose')
        self.assertFalse(t.evaluate('isFitMode() || state.currentTransposed'))

    def test_degree_does_not_erase_saved_courses(self):
        t = self.page
        t.evaluate("""() => {
            const c = getListCourses().find(c => isSelectable(c) && c.units);
            addCourse(getCourseId(c));
            elements.degreeSelect.value = getDegreeOptions().find(d => d !== c.degree);
            elements.degreeSelect.dispatchEvent(new Event('change'));
        }""")
        self.assertGreater(t.evaluate('getTotalUnits()'), 0)
        t.tap('#viewBtnCourses')
        t.tap('#btnOpenFilters')
        t.locator('#filterBarSheet [data-filter=day]').first.tap()
        self.assertEqual(t.evaluate('state.filters.days.size'), 1)
        t.reload()
        t.wait_for_selector('.agenda-session')
        self.assertEqual(t.evaluate('state.selectedCourses.length'), 1)
        self.assertGreater(t.evaluate('getTotalUnits()'), 0)

    def test_time_conflict_and_import(self):
        t = self.page
        t.evaluate("""() => {
            const first = getListCourses().find(c => c.schedule.length && isSelectable(c));
            const other = getListCourses().find(c => isSelectable(c) && c.code !== first.code && checkConflict(c,first).hasConflict);
            addCourse(getCourseId(other));
            window.file = JSON.stringify(buildExportJson());
            undoSchedule();
            addCourse(getCourseId(first));
            window.original = state.selectedCourses[0];
            addCourse(getCourseId(other));
        }""")
        t.tap('#btnForceAddConflict')
        self.assertTrue(t.evaluate('state.selectedCourses.length===1 && state.selectedCourses[0] !== original'))
        t.evaluate('undoSchedule();validateIoText(window.file)')
        self.assertEqual(t.locator('.io-conflict-pair').count(), 1)
        t.evaluate("document.querySelector('.io-conflict-option [value=b]').click()")
        self.assertTrue(t.evaluate('elements.btnIoApply.disabled'))
        t.evaluate("elements.ioModeReplace.click()")
        self.assertFalse(t.evaluate('elements.btnIoApply.disabled'))
        t.evaluate("elements.ioModeAdd.click();document.querySelector('.io-conflict-option [value=a]').click();applyIoImport()")
        self.assertTrue(t.evaluate('state.selectedCourses.length === 1 && state.selectedCourses[0] !== original'))
        t.evaluate('undoSchedule()')
        self.assertTrue(t.evaluate('state.selectedCourses[0] === original'))

    def test_alternating_classes(self):
        t = self.page
        t.evaluate("""() => {
            const slot = parseSessionChunk('جمعه ساعت ۸ تا ۱۰');
            for (const parity of ['odd','even']) {
                const course = {...state.defaultCourses[0], code:parity, group:'1',
                    schedule:[{...slot, cadence:'biweekly', parity}]};
                state.defaultCourses.push(course);
            }
            invalidateCourseIndex();
            addCourse('odd-1');
            addCourse('even-1');
        }""")
        self.assertEqual(t.locator('#scheduleBody .parity-half').count(), 2)
        ics = t.evaluate("buildIcsContent('even')")
        self.assertEqual(ics.count('INTERVAL=2;BYDAY=FR'), 2)
        self.assertEqual(len(set(x for x in ics.splitlines() if x.startswith('DTSTART:'))), 2)
        t.evaluate("removeCourse('even-1')")
        self.assertEqual(t.locator('#scheduleBody .parity-half').count(), 0)

    def test_responsive_layout(self):
        t = self.page
        t.evaluate('getListCourses().filter(isSelectable).slice(0,3).forEach(c=>addCourse(getCourseId(c)))')
        for width in (320, 360, 430, 768, 1023, 1024, 1440, 390):
            t.set_viewport_size({'width': width, 'height': 740})
            if width < 1024:
                t.tap('#viewBtnCourses')
                self.assertTrue(t.is_visible('#dockFab'))
                dock = t.locator('#viewDock').bounding_box()
                self.assertGreater(dock['x'], 0)
                self.assertLess(dock['y'] + dock['height'], 740)
                t.fill('#searchInput', '۳۱۲۰۱۱')
                t.wait_for_function('document.querySelectorAll("#resultsList .course-result").length === 1')
                card = t.locator('#resultsList .course-result').bounding_box()
                self.assertLess(card['y'] + card['height'], dock['y'])
                t.fill('#searchInput', '')
                t.wait_for_function('document.querySelectorAll("#resultsList .course-result").length > 1')
                t.tap('#viewBtnSchedule')
            else:
                t.wait_for_selector('#panelList .course-result')
                self.assertEqual(t.locator('#panelList .course-result').count(), 36)
            self.assertTrue(t.evaluate('document.documentElement.scrollWidth <= innerWidth'), width)


if __name__ == '__main__':
    unittest.main()
