import unittest
from archive_three_plan_drive import archive_one, digest

class ArchiveTest(unittest.TestCase):
    def test_recovery(self):
        data=b"exact evidence"; sha=digest(data); state={}; files={}; calls=[]
        def allocate(): calls.append("allocate"); return "reserved_id_12345"
        def persist(i): state["id"]=i; return i
        def upload(i,b,s): files[i]=b; calls.append("upload"); raise TimeoutError()
        args=(data,sha,lambda:state.get("id"),allocate,persist,files.get,upload)
        self.assertEqual(archive_one(*args),"reserved_id_12345")
        self.assertEqual(archive_one(*args),"reserved_id_12345")
        self.assertEqual(calls,["allocate","upload"])
        files[state["id"]]=b"corrupt"
        with self.assertRaises(RuntimeError): archive_one(*args)
        self.assertEqual(calls,["allocate","upload"])
    def test_preexisting_reservation(self):
        data=b"x"; calls=[]
        def upload(i,b,s): calls.append(i)
        with self.assertRaises(RuntimeError):
            archive_one(data,digest(data),lambda:"existing_id_123",lambda:self.fail("allocate"),lambda _:self.fail("persist"),lambda _:None,upload)
        self.assertEqual(calls,["existing_id_123"])
    def test_bad_source(self):
        with self.assertRaises(ValueError):
            archive_one(b"x","0"*64,*([lambda *args:self.fail("side effect")]*5))

if __name__=="__main__": unittest.main()
